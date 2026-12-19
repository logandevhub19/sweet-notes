-- Sweet Notes: Milestone 2 (letters)
-- Run this whole file ONCE in Supabase > SQL Editor > New query.

create table letters (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples(id),
  sender uuid not null references profiles(id) default auth.uid(),
  recipient uuid references profiles(id),
  title text not null default '' check (char_length(title) <= 120),
  body text not null default '' check (char_length(body) <= 20000),
  status text not null default 'draft' check (status in ('draft','sent')),
  unlock_at timestamptz,
  sent_at timestamptz,
  opened_at timestamptz,
  recipient_favorite boolean not null default false,
  recipient_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index letters_sender_idx on letters(sender, status, updated_at desc);
create index letters_recipient_idx on letters(recipient, status, sent_at desc);
alter table letters enable row level security;

-- Only the SENDER can touch the table directly. Recipients get letters through
-- the functions below, which keep sealed letters locked on the server.
revoke insert, update on letters from authenticated;
grant insert (couple_id, title, body) on letters to authenticated;
grant update (title, body) on letters to authenticated;

create policy "sender reads own" on letters for select using (sender = auth.uid());
create policy "sender creates drafts" on letters for insert
  with check (sender = auth.uid() and status = 'draft'
    and couple_id = (select couple_id from profiles where id = auth.uid()));
create policy "sender edits drafts" on letters for update
  using (sender = auth.uid() and status = 'draft')
  with check (sender = auth.uid() and status = 'draft');
create policy "sender deletes drafts or unopened" on letters for delete
  using (sender = auth.uid() and (status = 'draft' or opened_at is null));

create function touch_letter() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger letters_touch before update on letters
  for each row execute function touch_letter();

-- Send a draft now, or seal it until p_unlock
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
end $$;

-- The inbox list. Titles of sealed letters are hidden; bodies are never included here.
create or replace function my_inbox() returns table(
  id uuid, sender_name text, title text, sent_at timestamptz, unlock_at timestamptz,
  locked boolean, opened_at timestamptz, is_favorite boolean, is_archived boolean)
language sql security definer set search_path = public as $$
  select l.id, p.name,
         case when l.unlock_at is null or l.unlock_at <= now() then l.title end,
         l.sent_at, l.unlock_at,
         (l.unlock_at is not null and l.unlock_at > now()),
         l.opened_at, l.recipient_favorite, l.recipient_archived
  from letters l join profiles p on p.id = l.sender
  where l.recipient = auth.uid() and l.status = 'sent'
  order by l.sent_at desc
$$;

-- Open one letter. Refuses while sealed (uses the SERVER clock). Records the read time.
create or replace function open_letter(p_id uuid) returns json language plpgsql
security definer set search_path = public as $$
declare l letters; sname text; first_open boolean := false; ts timestamptz := now();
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
  end if;
  select name into sname from profiles where id = l.sender;
  return json_build_object('id', l.id, 'from_name', sname, 'title', l.title, 'body', l.body,
    'sent_at', l.sent_at, 'opened_at', l.opened_at, 'first_open', first_open,
    'is_favorite', l.recipient_favorite, 'is_archived', l.recipient_archived);
end $$;

create or replace function set_letter_flags(p_id uuid, p_fav boolean, p_arch boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  update letters set recipient_favorite = p_fav, recipient_archived = p_arch
    where id = p_id and recipient = auth.uid() and status = 'sent'
      and (unlock_at is null or unlock_at <= now());
  if not found then raise exception 'Letter not found'; end if;
end $$;
