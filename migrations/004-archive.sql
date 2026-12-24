-- What the old site held, as files made for reading: an index, the changes of every chapter with what was
-- said about them, and their .tas files in one .zip per chapter. "npm run next -- archive" works them out
-- from the old tables, which are neither changed here nor there.
-- Nothing that exists is changed, and running this again changes nothing. NEXT.md says how to undo it.
begin;
create schema if not exists atelier_archive;
revoke all on schema atelier_archive from public;

create table if not exists atelier_archive.files(
  name text primary key check(name ~ '^[a-z0-9-]{1,60}\.(json|zip)$'),
  sha text not null check(length(sha)=64), -- of what is inside. Packed again elsewhere, the bytes can differ
  body bytea not null check(octet_length(body)<=4200000), -- a .json is gzip. One answer can take 4.5 MB
  made timestamptz not null default now());

-- Supabase can serve tables over its own API. With row security on and no policy it returns nothing.
alter table atelier_archive.files enable row level security;

-- The account that makes them (see scripts/next-online.ts) can add files and put newer ones in their place.
-- It can not delete any.
do $$ begin
  if exists(select from pg_roles where rolname='atelier_sync') then
    grant usage on schema atelier_archive to atelier_sync;
    grant select,insert,update on atelier_archive.files to atelier_sync;
  end if;
end $$;
commit;

-- 16 old tables, 9 of the new site, 2 of what visitors send in, this one, and how many files it has.
select count(*) filter(where schemaname='atelier') as old_tables,
  count(*) filter(where schemaname='atelier_next') as new_tables,
  count(*) filter(where schemaname='atelier_desk') as desk_tables,
  count(*) filter(where schemaname='atelier_archive') as archive_tables,
  (select count(*) from atelier_archive.files) as files
from pg_tables;
