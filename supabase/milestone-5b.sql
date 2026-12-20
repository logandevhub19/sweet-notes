-- Sweet Notes: Milestone 5B (push notifications)
-- Run this whole file ONCE in Supabase > SQL Editor > New query,
-- AFTER you have deployed the send-push function and added its secrets.

create extension if not exists pg_net;
create extension if not exists pg_cron;

alter table notification_prefs add column if not exists tz text;

-- one row per device that turned push on
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh_key text not null,
  auth_key text not null,
  created_at timestamptz not null default now()
);
alter table push_subscriptions enable row level security;   -- no policies: only the functions below touch it

create or replace function save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_endpoint is null or p_endpoint not like 'https://%' or char_length(p_endpoint) > 1000 then
    raise exception 'Bad subscription';
  end if;
  insert into push_subscriptions(user_id, endpoint, p256dh_key, auth_key)
    values (auth.uid(), p_endpoint, p_p256dh, p_auth)
    on conflict (endpoint) do update
      set user_id = auth.uid(), p256dh_key = excluded.p256dh_key, auth_key = excluded.auth_key;
  delete from push_subscriptions where id in (
    select id from push_subscriptions where user_id = auth.uid() order by created_at desc offset 5);
end $$;

create or replace function remove_push_subscription(p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end $$;

-- notify() now also lets the "test" kind through
create or replace function notify(p_user uuid, p_kind text, p_data json) returns void
language plpgsql security definer set search_path = public as $$
declare pr notification_prefs; allowed boolean;
begin
  if p_user is null then return; end if;
  select * into pr from notification_prefs where user_id = p_user;
  allowed := case
    when p_kind = 'test' then true
    when p_kind in ('letter_received', 'letter_sealed') then coalesce(pr.letters, true)
    when p_kind = 'letter_unlocked' then coalesce(pr.unlocks, true)
    when p_kind = 'letter_opened' then coalesce(pr.receipts, true)
    else coalesce(pr.connection, true) end;
  if allowed then insert into notifications(user_id, kind, data) values (p_user, p_kind, p_data); end if;
end $$;

create or replace function send_test_push() returns void language plpgsql
security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  perform notify(auth.uid(), 'test', '{}'::json);
end $$;

-- Every new notification becomes a push (generic text only, never letter contents)
create or replace function push_on_notification() returns trigger language plpgsql
security definer set search_path = public as $$
declare
  cfg_url text; cfg_secret text; subs jsonb; pr notification_prefs;
  d json := new.data; ttl text; bdy text; lt letters;
  from_name text := coalesce(new.data->>'from_name', new.data->>'name', 'Your partner');
  cur time; s time; e time;
begin
  select decrypted_secret into cfg_url from vault.decrypted_secrets where name = 'push_url';
  select decrypted_secret into cfg_secret from vault.decrypted_secrets where name = 'push_secret';
  if cfg_url is null or cfg_secret is null then return new; end if;

  select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh_key, 'auth', auth_key))
    into subs from push_subscriptions where user_id = new.user_id;
  if subs is null then return new; end if;

  select * into pr from notification_prefs where user_id = new.user_id;
  if new.kind <> 'test' and coalesce(pr.quiet_enabled, false) and pr.tz is not null then
    cur := (now() at time zone pr.tz)::time; s := pr.quiet_start::time; e := pr.quiet_end::time;
    if s <> e and ((s < e and cur >= s and cur < e) or (s > e and (cur >= s or cur < e))) then
      return new;   -- quiet hours: keep the in-app notification, skip the push
    end if;
  end if;

  case new.kind
    when 'letter_received'     then ttl := 'New letter from ' || from_name;              bdy := 'Open Sweet Notes to read it.';
    when 'letter_sealed'       then ttl := from_name || ' sent you a sealed letter';     bdy := 'It opens at the time they chose.';
    when 'letter_unlocked'     then ttl := 'A sealed letter just opened';                bdy := 'From ' || from_name || '.';
    when 'letter_opened'       then ttl := from_name || ' opened your letter';           bdy := 'They''ve read it.';
    when 'partner_connected'   then ttl := from_name || ' accepted your invitation';     bdy := 'You''re connected.';
    when 'partner_disconnected' then ttl := from_name || ' disconnected';                bdy := 'Your connection has ended.';
    when 'test'                then ttl := 'Test notification';                          bdy := 'Push notifications are working on this device.';
    else ttl := 'Sweet Notes'; bdy := 'You have a new update.';
  end case;

  -- letter titles only appear if this person turned that on
  if coalesce(pr.show_titles, false) and new.kind in ('letter_received', 'letter_unlocked')
     and (new.data->>'letter_id') is not null then
    select * into lt from letters where id = (new.data->>'letter_id')::uuid;
    if found and (lt.unlock_at is null or lt.unlock_at <= now()) and char_length(coalesce(lt.title, '')) > 0 then
      bdy := '“' || left(lt.title, 80) || '”';
    end if;
  end if;

  perform net.http_post(
    url := cfg_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', cfg_secret),
    body := jsonb_build_object('subs', subs, 'title', ttl, 'body', bdy, 'tag', new.id::text));
  return new;
exception when others then
  return new;   -- a push problem must never stop a notification from being saved
end $$;

drop trigger if exists notifications_push on notifications;
create trigger notifications_push after insert on notifications
  for each row execute function push_on_notification();

-- A sealed letter unlocks on time even when nobody has the app open: check every minute
create or replace function gen_unlock_notifications_all() returns void language plpgsql
security definer set search_path = public as $$
declare r record;
begin
  for r in
    with u as (
      update letters set unlock_notified = true
      where status = 'sent' and unlock_at is not null and unlock_at <= now() and not unlock_notified
      returning letters.id as lid, letters.sender as sid, letters.recipient as rid)
    select * from u
  loop
    perform notify(r.rid, 'letter_unlocked', json_build_object('letter_id', r.lid,
      'from_name', coalesce((select name from profiles where id = r.sid), 'Your former partner')));
  end loop;
end $$;

select cron.schedule('sweet-notes-unlocks', '* * * * *', $$select public.gen_unlock_notifications_all()$$);

-- permissions
revoke execute on function push_on_notification(), gen_unlock_notifications_all() from public, anon, authenticated;
revoke execute on function save_push_subscription(text, text, text), remove_push_subscription(text), send_test_push()
  from public, anon;
grant execute on function save_push_subscription(text, text, text), remove_push_subscription(text), send_test_push()
  to authenticated;
