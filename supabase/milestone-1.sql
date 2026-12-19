-- Sweet Notes: Milestone 1 (accounts + pairing)
-- Run this whole file ONCE in Supabase > SQL Editor > New query.
-- It resets the old test pairing and letters (test data only). Accounts are kept.

-- ===== Part 1: remove the old test structures =====
drop policy if exists "partner reads unlocked" on storage.objects;
drop function if exists my_inbox();
drop function if exists partner_distance_miles();
drop function if exists accept_invite(text);
drop function if exists create_invite();
drop function if exists my_partner();
drop table if exists letters;
drop table if exists invites;
alter table profiles drop column if exists partner_id;

-- ===== Part 2: profiles =====
alter table profiles add column if not exists couple_id uuid;
alter table profiles add column if not exists avatar_path text;
alter table profiles drop constraint if exists name_len;
alter table profiles add constraint name_len check (char_length(name) between 1 and 40);

revoke update on profiles from authenticated;
grant update (name, avatar_path, share_location, lat, lng, loc_updated) on profiles to authenticated;

-- ===== Part 3: couples =====
create table couples (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'active' check (status in ('active','ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_by uuid references profiles(id)
);
create table couple_members (
  couple_id uuid not null references couples(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (couple_id, user_id)
);
alter table couples enable row level security;
alter table couple_members enable row level security;
alter table profiles add constraint profiles_couple_fk foreign key (couple_id) references couples(id);

create policy "members read their couples" on couples for select
  using (exists (select 1 from couple_members m where m.couple_id = couples.id and m.user_id = auth.uid()));
create policy "read own membership" on couple_members for select
  using (user_id = auth.uid());

-- ===== Part 4: invites =====
create table invites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  from_user uuid not null references profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending','accepted','declined','cancelled','expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '48 hours',
  responded_at timestamptz
);
create unique index one_pending_invite on invites(from_user) where status = 'pending';
alter table invites enable row level security;   -- no policies: only the functions below touch it

create or replace function create_invite() returns json language plpgsql
security definer set search_path = public as $$
declare me profiles; c text; exp timestamptz;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into me from profiles where id = auth.uid();
  if me.couple_id is not null then raise exception 'You are already connected'; end if;
  update invites set status = 'expired', responded_at = now()
    where from_user = auth.uid() and status = 'pending' and expires_at <= now();
  update invites set status = 'cancelled', responded_at = now()
    where from_user = auth.uid() and status = 'pending';
  c := upper(substr(md5(gen_random_uuid()::text), 1, 10));
  insert into invites(code, from_user) values (c, auth.uid()) returning expires_at into exp;
  return json_build_object('code', c, 'expires_at', exp);
end $$;

create or replace function my_invite() returns json language sql
security definer set search_path = public as $$
  select json_build_object('code', code, 'expires_at', expires_at)
  from invites
  where from_user = auth.uid() and status = 'pending' and expires_at > now()
  limit 1
$$;

create or replace function cancel_invite() returns void language plpgsql
security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  update invites set status = 'cancelled', responded_at = now()
    where from_user = auth.uid() and status = 'pending';
end $$;

create or replace function preview_invite(c text) returns json language plpgsql
security definer set search_path = public as $$
declare inv invites; sender profiles;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into inv from invites where code = upper(trim(c));
  if not found or inv.status <> 'pending' or inv.expires_at <= now() then
    raise exception 'This invite is no longer valid';
  end if;
  if inv.from_user = auth.uid() then raise exception 'That is your own invite code'; end if;
  select * into sender from profiles where id = inv.from_user;
  if sender.couple_id is not null then raise exception 'This invite is no longer valid'; end if;
  return json_build_object('from_name', sender.name, 'expires_at', inv.expires_at);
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
end $$;

create or replace function decline_invite(c text) returns void language plpgsql
security definer set search_path = public as $$
declare inv invites;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into inv from invites where code = upper(trim(c)) for update;
  if not found or inv.status <> 'pending' or inv.expires_at <= now() or inv.from_user = auth.uid() then
    raise exception 'This invite is no longer valid';
  end if;
  update invites set status = 'declined', responded_at = now() where id = inv.id;
end $$;

-- ===== Part 5: partner info + disconnect =====
create or replace function my_partner()
returns table(id uuid, name text, avatar_path text, connected_since timestamptz)
language sql security definer set search_path = public as $$
  select p.id, p.name, p.avatar_path, c.created_at
  from profiles me
  join profiles p on p.couple_id = me.couple_id and p.id <> me.id
  join couples c on c.id = me.couple_id
  where me.id = auth.uid()
$$;

create or replace function disconnect_partner() returns void language plpgsql
security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select couple_id into cid from profiles where id = auth.uid();
  if cid is null then raise exception 'You are not connected'; end if;
  update profiles
    set couple_id = null, share_location = false, lat = null, lng = null, loc_updated = null
    where couple_id = cid;
  update couple_members set left_at = now() where couple_id = cid and left_at is null;
  update couples set status = 'ended', ended_at = now(), ended_by = auth.uid() where id = cid;
end $$;

create or replace function is_my_partner(uid text) returns boolean language sql
security definer set search_path = public as $$
  select exists (
    select 1 from profiles me join profiles p on p.couple_id = me.couple_id
    where me.id = auth.uid() and me.couple_id is not null and p.id::text = uid)
$$;

-- ===== Part 6: profile pictures (private bucket) =====
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', false)
  on conflict (id) do nothing;

create policy "avatar insert own" on storage.objects for insert
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar update own" on storage.objects for update
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar delete own" on storage.objects for delete
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar read own or partner" on storage.objects for select
  using (bucket_id = 'avatars' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or is_my_partner((storage.foldername(name))[1])));
