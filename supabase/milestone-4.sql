-- Sweet Notes: Milestone 4 (cities + distance)
-- Run this whole file ONCE in Supabase > SQL Editor > New query.
-- Run it BEFORE you push the new app files.

alter table profiles
  add column if not exists city_name text,
  add column if not exists city_lat double precision,
  add column if not exists city_lng double precision,
  add column if not exists city_updated timestamptz,
  add column if not exists distance_unit text not null default 'mi';
alter table profiles add constraint distance_unit_ok check (distance_unit in ('mi','km'));

-- people can change their unit directly; cities only go through the functions below
grant update (distance_unit) on profiles to authenticated;

create or replace function set_my_city(p_name text, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_name is null or char_length(trim(p_name)) = 0 or char_length(p_name) > 120 then
    raise exception 'Choose a city';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'That location is not valid';
  end if;
  update profiles
    set city_name = trim(p_name), city_lat = round(p_lat::numeric, 2),
        city_lng = round(p_lng::numeric, 2), city_updated = now()
    where id = auth.uid();
end $$;

create or replace function clear_my_city() returns void language plpgsql
security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  update profiles set city_name = null, city_lat = null, city_lng = null, city_updated = null
    where id = auth.uid();
end $$;

-- Shares only city names, timestamps and the distance. Coordinates never leave the server.
create or replace function couple_distance() returns json language sql
security definer set search_path = public as $$
  select json_build_object(
    'my_city', me.city_name, 'partner_city', p.city_name,
    'my_updated', me.city_updated, 'partner_updated', p.city_updated,
    'miles', case when me.city_lat is not null and p.city_lat is not null then
      3958.8 * 2 * asin(least(1, sqrt(
        power(sin(radians(p.city_lat - me.city_lat) / 2), 2) +
        cos(radians(me.city_lat)) * cos(radians(p.city_lat)) *
        power(sin(radians(p.city_lng - me.city_lng) / 2), 2)))) end)
  from profiles me
  join profiles p on p.couple_id = me.couple_id and p.id <> me.id
  where me.id = auth.uid() and me.couple_id is not null
$$;

-- Disconnecting also removes your city, so a future partner never sees it
create or replace function disconnect_partner() returns void language plpgsql
security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select couple_id into cid from profiles where id = auth.uid();
  if cid is null then raise exception 'You are not connected'; end if;
  update profiles
    set couple_id = null, share_location = false, lat = null, lng = null, loc_updated = null,
        city_name = null, city_lat = null, city_lng = null, city_updated = null
    where couple_id = cid;
  update couple_members set left_at = now() where couple_id = cid and left_at is null;
  update couples set status = 'ended', ended_at = now(), ended_by = auth.uid() where id = cid;
end $$;

revoke execute on function set_my_city(text, double precision, double precision), clear_my_city(), couple_distance()
  from public, anon;
grant execute on function set_my_city(text, double precision, double precision), clear_my_city(), couple_distance()
  to authenticated;
