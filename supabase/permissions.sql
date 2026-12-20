-- Sweet Notes: table + function permissions for signed-in users.
-- Run once in Supabase > SQL Editor (after milestone-1.sql and milestone-2.sql).
grant usage on schema public to authenticated;
grant select on profiles to authenticated;
grant select on couples, couple_members to authenticated;
grant select, delete on letters to authenticated;

revoke execute on function
  create_invite(), my_invite(), cancel_invite(), preview_invite(text),
  accept_invite(text), decline_invite(text), my_partner(), disconnect_partner(),
  is_my_partner(text), send_letter(uuid, timestamptz), my_inbox(),
  open_letter(uuid), set_letter_flags(uuid, boolean, boolean)
  from public, anon;
grant execute on function
  create_invite(), my_invite(), cancel_invite(), preview_invite(text),
  accept_invite(text), decline_invite(text), my_partner(), disconnect_partner(),
  is_my_partner(text), send_letter(uuid, timestamptz), my_inbox(),
  open_letter(uuid), set_letter_flags(uuid, boolean, boolean)
  to authenticated;
