-- Sweet Notes: Milestone 3 (voice notes + photos in letters)
-- Run this whole file ONCE in Supabase > SQL Editor > New query.
-- Run it BEFORE you push the new app files.

create table letter_attachments (
  id uuid primary key default gen_random_uuid(),
  letter_id uuid not null references letters(id) on delete cascade,
  kind text not null check (kind in ('voice','photo')),
  path text not null unique,
  mime text not null,
  size integer not null check (size > 0),
  created_at timestamptz not null default now()
);
create index letter_attachments_letter_idx on letter_attachments(letter_id);
alter table letter_attachments enable row level security;
create policy "sender reads own attachments" on letter_attachments for select
  using (exists (select 1 from letters l where l.id = letter_id and l.sender = auth.uid()));
grant select on letter_attachments to authenticated;   -- writes only go through the functions below

-- private bucket for letter files (8 MB max per file)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('letters', 'letters', false, 8388608,
  array['audio/mp4','audio/webm','audio/ogg','audio/mpeg','audio/aac','audio/x-m4a','audio/wav',
        'image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- Can the signed-in user read this file as a RECEIVED letter? Only once it is unlocked.
create or replace function can_read_letter_file(p text) returns boolean language sql
security definer set search_path = public as $$
  select exists (
    select 1 from letter_attachments a join letters l on l.id = a.letter_id
    where a.path = p and l.recipient = auth.uid() and l.status = 'sent'
      and (l.unlock_at is null or l.unlock_at <= now()))
$$;

create policy "letters upload own" on storage.objects for insert
  with check (bucket_id = 'letters' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "letters read own" on storage.objects for select
  using (bucket_id = 'letters' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "letters read received" on storage.objects for select
  using (bucket_id = 'letters' and can_read_letter_file(name));
-- you can delete your own files only while they belong to a draft (never from a sent letter)
create policy "letters delete own drafts" on storage.objects for delete
  using (bucket_id = 'letters' and (storage.foldername(name))[1] = auth.uid()::text
    and not exists (select 1 from letter_attachments a join letters l on l.id = a.letter_id
                    where a.path = objects.name and l.status = 'sent'));

create or replace function add_attachment(p_letter uuid, p_kind text, p_path text, p_size integer, p_mime text)
returns json language plpgsql security definer set search_path = public as $$
declare l letters; prefix text; nv int; np int; newid uuid; oldp text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into l from letters where id = p_letter and sender = auth.uid() for update;
  if not found then raise exception 'Letter not found'; end if;
  if l.status <> 'draft' then raise exception 'This letter was already sent'; end if;
  if p_kind not in ('voice','photo') then raise exception 'Unknown attachment type'; end if;
  prefix := auth.uid()::text || '/' || p_letter::text || '/';
  if left(p_path, length(prefix)) <> prefix or position('/' in substr(p_path, length(prefix) + 1)) > 0 then
    raise exception 'Bad file path';
  end if;
  if p_kind = 'voice' and (p_mime not like 'audio/%' or p_size > 8388608) then
    raise exception 'That voice note is too large';
  end if;
  if p_kind = 'photo' and (p_mime not like 'image/%' or p_size > 6291456) then
    raise exception 'That photo is too large';
  end if;
  select count(*) filter (where kind = 'photo') into np from letter_attachments where letter_id = p_letter;
  if p_kind = 'photo' and np >= 4 then raise exception 'You can add up to 4 photos'; end if;
  if p_kind = 'voice' then   -- a new voice note replaces the old one
    delete from letter_attachments where letter_id = p_letter and kind = 'voice' returning path into oldp;
  end if;
  insert into letter_attachments(letter_id, kind, path, mime, size)
    values (p_letter, p_kind, p_path, p_mime, p_size) returning id into newid;
  return json_build_object('id', newid, 'replaced', oldp);
end $$;

create or replace function remove_attachment(p_id uuid) returns text language plpgsql
security definer set search_path = public as $$
declare a letter_attachments; l letters;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into a from letter_attachments where id = p_id;
  if not found then raise exception 'Attachment not found'; end if;
  select * into l from letters where id = a.letter_id and sender = auth.uid();
  if not found then raise exception 'Attachment not found'; end if;
  if l.status <> 'draft' then raise exception 'This letter was already sent'; end if;
  delete from letter_attachments where id = p_id;
  return a.path;
end $$;

-- open_letter now also returns the letter's attachments (only after it unlocks)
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
  end if;
  select name into sname from profiles where id = l.sender;
  select coalesce(json_agg(json_build_object('id', a.id, 'kind', a.kind, 'path', a.path, 'mime', a.mime)
                           order by a.created_at), '[]'::json)
    into atts from letter_attachments a where a.letter_id = p_id;
  return json_build_object('id', l.id, 'from_name', sname, 'title', l.title, 'body', l.body,
    'sent_at', l.sent_at, 'opened_at', l.opened_at, 'first_open', first_open,
    'is_favorite', l.recipient_favorite, 'is_archived', l.recipient_archived, 'attachments', atts);
end $$;

revoke execute on function can_read_letter_file(text), add_attachment(uuid, text, text, integer, text), remove_attachment(uuid)
  from public, anon;
grant execute on function can_read_letter_file(text), add_attachment(uuid, text, text, integer, text), remove_attachment(uuid)
  to authenticated;
