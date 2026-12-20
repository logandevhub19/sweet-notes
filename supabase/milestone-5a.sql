-- Sweet Notes: Milestone 5A (notifications, data export, account deletion)
-- Run this whole file ONCE in Supabase > SQL Editor > New query.
-- Run it BEFORE you push the new app files.

-- ===== keep letters when an account is deleted =====
alter table letters add column if not exists unlock_notified boolean not null default false;
update letters set unlock_notified = true where unlock_at is null or unlock_at <= now();

alter table letters alter column sender drop not null;
alter table letters drop constraint if exists letters_sender_fkey;
alter table letters add constraint letters_sender_fkey foreign key (sender) references profiles(id) on delete set null;
alter table letters drop constraint if exists letters_recipient_fkey;
alter table letters add constraint letters_recipient_fkey foreign key (recipient) references profiles(id) on delete set null;
alter table couples drop constraint if exists couples_ended_by_fkey;
alter table couples add constraint couples_ended_by_fkey foreign key (ended_by) references profiles(id) on delete set null;

-- ===== notification settings =====
create table notification_prefs (
  user_id uuid primary key references profiles(id) on delete cascade,
  letters boolean not null default true,
  unlocks boolean not null default true,
  receipts boolean not null default true,
  connection boolean not null default true,
  show_titles boolean not null default false,
  quiet_enabled boolean not null default false,
  quiet_start text not null default '22:00' check (quiet_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_end text not null default '07:00' check (quiet_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  updated_at timestamptz not null default now()
);
alter table notification_prefs enable row level security;
create policy "own prefs" on notification_prefs for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on notification_prefs to authenticated;

-- ===== notifications (no letter text is ever stored here) =====
create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null,
  data json not null default '{}'::json,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_idx on notifications(user_id, created_at desc);
alter table notifications enable row level security;
create policy "own notifications" on notifications for select using (user_id = auth.uid());
grant select on notifications to authenticated;

create or replace function notify(p_user uuid, p_kind text, p_data json) returns void
language plpgsql security definer set search_path = public as $$
declare pr notification_prefs; allowed boolean;
begin
  if p_user is null then return; end if;
  select * into pr from notification_prefs where user_id = p_user;
  allowed := case
    when p_kind in ('letter_received', 'letter_sealed') then coalesce(pr.letters, true)
    when p_kind = 'letter_unlocked' then coalesce(pr.unlocks, true)
    when p_kind = 'letter_opened' then coalesce(pr.receipts, true)
    else coalesce(pr.connection, true) end;
  if allowed then insert into notifications(user_id, kind, data) values (p_user, p_kind, p_data); end if;
end $$;

-- sealed letters that have just unlocked become notifications the next time the app checks
create or replace function gen_unlock_notifications() returns void language plpgsql
security definer set search_path = public as $$
declare r record;
begin
  if auth.uid() is null then return; end if;
  for r in
    with u as (
      update letters set unlock_notified = true
      where recipient = auth.uid() and status = 'sent' and unlock_at is not null
        and unlock_at <= now() and not unlock_notified
      returning letters.id as lid, letters.sender as sid)
    select * from u
  loop
    perform notify(auth.uid(), 'letter_unlocked', json_build_object('letter_id', r.lid,
      'from_name', coalesce((select name from profiles where id = r.sid), 'Your former partner')));
  end loop;
end $$;

create or replace function my_notifications()
returns table(id uuid, kind text, data json, created_at timestamptz, read_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  perform gen_unlock_notifications();
  return query select n.id, n.kind, n.data, n.created_at, n.read_at
    from notifications n where n.user_id = auth.uid() order by n.created_at desc limit 50;
end $$;

create or replace function mark_notifications_read(p_ids uuid[] default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  update notifications n set read_at = now()
    where n.user_id = auth.uid() and n.read_at is null and (p_ids is null or n.id = any(p_ids));
end $$;

create or replace function clear_notifications() returns void language plpgsql
security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from notifications where user_id = auth.uid();
end $$;

-- ===== updated functions that now create notifications =====
create or replace function send_letter(p_id uuid, p_unlock timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare l letters; me profiles; partner uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into l from letters where id = p_id and sender = auth.uid() for update;
  if not found then raise exception 'Letter not found'; end if;
  if l.status <> 'draft' then raise exception 'This letter was already sent'; end if;
  if char_length(trim(l.body)) = 0 then raise exception 'Write something before sending'; end if;
  select * into me from profiles where id = auth.uid();
  if me.couple_id is null or me.couple_id <> l.couple_id then
    raise exception 'You are not connected to a partner';
  end if;
  select p.id into partner from profiles p where p.couple_id = me.couple_id and p.id <> me.id;
  if partner is null then raise exception 'Your partner is not connected'; end if;
  if p_unlock is not null and p_unlock <= now() then raise exception 'Choose a time in the future'; end if;
  if p_unlock is not null and p_unlock > now() + interval '10 years' then
    raise exception 'Choose a date within 10 years';
  end if;
  update letters set status = 'sent', recipient = partner, sent_at = now(), unlock_at = p_unlock
    where id = p_id;
  perform notify(partner, case when p_unlock is null then 'letter_received' else 'letter_sealed' end,
    json_build_object('letter_id', p_id, 'from_name', me.name, 'unlock_at', p_unlock));
end $$;

create or replace function my_inbox() returns table(
  id uuid, sender_name text, title text, sent_at timestamptz, unlock_at timestamptz,
  locked boolean, opened_at timestamptz, is_favorite boolean, is_archived boolean)
language sql security definer set search_path = public as $$
  select l.id, coalesce(p.name, 'Your former partner'),
         case when l.unlock_at is null or l.unlock_at <= now() then l.title end,
         l.sent_at, l.unlock_at,
         (l.unlock_at is not null and l.unlock_at > now()),
         l.opened_at, l.recipient_favorite, l.recipient_archived
  from letters l left join profiles p on p.id = l.sender
  where l.recipient = auth.uid() and l.status = 'sent'
  order by l.sent_at desc
$$;

create or replace function open_letter(p_id uuid) returns json language plpgsql
security definer set search_path = public as $$
declare l letters; sname text; first_open boolean := false; ts timestamptz := now(); atts json;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into l from letters
    where id = p_id and recipient = auth.uid() and status = 'sent' for update;
  if not found then raise exception 'Letter not found'; end if;
  if l.unlock_at is not null and l.unlock_at > now() then
    raise exception 'This letter is still sealed';
  end if;
  if l.opened_at is null then
    update letters set opened_at = ts where id = p_id;
    l.opened_at := ts;
    first_open := true;
    perform notify(l.sender, 'letter_opened', json_build_object('letter_id', l.id,
      'from_name', (select name from profiles where id = auth.uid())));
  end if;
  select coalesce(name, 'Your former partner') into sname from profiles where id = l.sender;
  if sname is null then sname := 'Your former partner'; end if;
  select coalesce(json_agg(json_build_object('id', a.id, 'kind', a.kind, 'path', a.path, 'mime', a.mime)
                           order by a.created_at), '[]'::json)
    into atts from letter_attachments a where a.letter_id = p_id;
  return json_build_object('id', l.id, 'from_name', sname, 'title', l.title, 'body', l.body,
    'sent_at', l.sent_at, 'opened_at', l.opened_at, 'first_open', first_open,
    'is_favorite', l.recipient_favorite, 'is_archived', l.recipient_archived, 'attachments', atts);
end $$;

create or replace function accept_invite(c text) returns void language plpgsql
security definer set search_path = public as $$
declare inv invites; cid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into inv from invites where code = upper(trim(c)) for update;
  if not found or inv.status <> 'pending' or inv.expires_at <= now() or inv.from_user = auth.uid() then
    raise exception 'This invite is no longer valid';
  end if;
  perform 1 from profiles where id in (auth.uid(), inv.from_user) order by id for update;
  if exists (select 1 from profiles where id = auth.uid() and couple_id is not null) then
    raise exception 'You are already connected';
  end if;
  if exists (select 1 from profiles where id = inv.from_user and couple_id is not null) then
    raise exception 'This invite is no longer valid';
  end if;
  insert into couples default values returning id into cid;
  insert into couple_members(couple_id, user_id) values (cid, inv.from_user), (cid, auth.uid());
  update profiles set couple_id = cid where id in (inv.from_user, auth.uid());
  update invites set status = 'accepted', responded_at = now() where id = inv.id;
  update invites set status = 'cancelled', responded_at = now()
    where from_user = auth.uid() and status = 'pending';
  perform notify(inv.from_user, 'partner_connected',
    json_build_object('name', (select name from profiles where id = auth.uid())));
end $$;

create or replace function disconnect_partner() returns void language plpgsql
security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select couple_id into cid from profiles where id = auth.uid();
  if cid is null then raise exception 'You are not connected'; end if;
  perform notify((select p.id from profiles p where p.couple_id = cid and p.id <> auth.uid()),
    'partner_disconnected', json_build_object('name', (select name from profiles where id = auth.uid())));
  update profiles
    set couple_id = null, share_location = false, lat = null, lng = null, loc_updated = null,
        city_name = null, city_lat = null, city_lng = null, city_updated = null
    where couple_id = cid;
  update couple_members set left_at = now() where couple_id = cid and left_at is null;
  update couples set status = 'ended', ended_at = now(), ended_by = auth.uid() where id = cid;
end $$;

-- ===== download my data =====
create or replace function export_my_data() returns json language sql
security definer set search_path = public as $$
  select json_build_object(
    'exported_at', now(),
    'note', 'Received letters you have not opened yet are not included. Download links for photos and voice notes expire after one hour.',
    'account', (select json_build_object('email', u.email, 'created_at', u.created_at) from auth.users u where u.id = auth.uid()),
    'profile', (select json_build_object('name', p.name, 'city', p.city_name, 'city_updated', p.city_updated,
                  'distance_unit', p.distance_unit) from profiles p where p.id = auth.uid()),
    'partner', (select json_build_object('name', p.name, 'connected_since', c.created_at)
                from profiles me join profiles p on p.couple_id = me.couple_id and p.id <> me.id
                join couples c on c.id = me.couple_id where me.id = auth.uid()),
    'letters_sent', coalesce((select json_agg(json_build_object(
        'id', l.id, 'title', l.title, 'body', l.body, 'status', l.status, 'created_at', l.created_at,
        'sent_at', l.sent_at, 'unlock_at', l.unlock_at, 'opened_at', l.opened_at,
        'attachments', (select coalesce(json_agg(json_build_object('kind', a.kind, 'path', a.path, 'mime', a.mime)), '[]'::json)
                        from letter_attachments a where a.letter_id = l.id)) order by l.created_at)
      from letters l where l.sender = auth.uid()), '[]'::json),
    'letters_received', coalesce((select json_agg(json_build_object(
        'id', l.id, 'from', coalesce(s.name, 'Your former partner'), 'title', l.title, 'body', l.body,
        'sent_at', l.sent_at, 'opened_at', l.opened_at,
        'attachments', (select coalesce(json_agg(json_build_object('kind', a.kind, 'path', a.path, 'mime', a.mime)), '[]'::json)
                        from letter_attachments a where a.letter_id = l.id)) order by l.sent_at)
      from letters l left join profiles s on s.id = l.sender
      where l.recipient = auth.uid() and l.status = 'sent' and l.opened_at is not null), '[]'::json),
    'notification_settings', (select to_json(np) from notification_prefs np where np.user_id = auth.uid()),
    'notifications', coalesce((select json_agg(json_build_object('kind', n.kind, 'created_at', n.created_at, 'read_at', n.read_at)
                               order by n.created_at) from notifications n where n.user_id = auth.uid()), '[]'::json)
  )
$$;

-- ===== delete my account (two steps so the app can clean up files in between) =====
create or replace function prepare_account_deletion() returns json language plpgsql
security definer set search_path = public as $$
declare paths json;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select coalesce(json_agg(a.path), '[]'::json) into paths
    from letter_attachments a join letters l on l.id = a.letter_id
    where l.sender = auth.uid() and (l.status = 'draft' or l.opened_at is null);
  delete from letters where sender = auth.uid() and (status = 'draft' or opened_at is null);
  return json_build_object('paths', paths, 'avatar', (select avatar_path from profiles where id = auth.uid()));
end $$;

create or replace function delete_my_account() returns void language plpgsql
security definer set search_path = public as $$
declare me profiles; partner uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into me from profiles where id = auth.uid();
  if me.couple_id is not null then
    select p.id into partner from profiles p where p.couple_id = me.couple_id and p.id <> me.id;
    perform notify(partner, 'partner_disconnected', json_build_object('name', me.name));
    update profiles
      set couple_id = null, share_location = false, lat = null, lng = null, loc_updated = null,
          city_name = null, city_lat = null, city_lng = null, city_updated = null
      where couple_id = me.couple_id;
    update couple_members set left_at = now() where couple_id = me.couple_id and left_at is null;
    update couples set status = 'ended', ended_at = now(), ended_by = me.id where id = me.couple_id;
  end if;
  delete from letters where sender = auth.uid() and (status = 'draft' or opened_at is null);
  delete from auth.users where id = auth.uid();
  delete from letters where sender is null and recipient is null;
end $$;

-- ===== permissions =====
revoke execute on function notify(uuid, text, json), gen_unlock_notifications() from public, anon, authenticated;
revoke execute on function my_notifications(), mark_notifications_read(uuid[]), clear_notifications(),
  export_my_data(), prepare_account_deletion(), delete_my_account() from public, anon;
grant execute on function my_notifications(), mark_notifications_read(uuid[]), clear_notifications(),
  export_my_data(), prepare_account_deletion(), delete_my_account() to authenticated;
