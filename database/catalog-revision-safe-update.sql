-- Run after store-efficiency.sql. Supabase API sessions enforce safeupdate.
create or replace function jt_private.bump_catalog() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update jt_private.catalog_revision set revision=gen_random_uuid()
    where singleton=true;
  return null;
end $$;
