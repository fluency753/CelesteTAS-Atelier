-- Pictures of the rooms of what visitors sent in, from the moment it is let in until the sync brings the routes
-- of that file. They can be made again, so backups leave them out. Nothing that exists is changed, and running
-- this again changes nothing. NEXT.md says how to undo it.
begin;
-- `d` and the pieces are what atelier_next.tracks and track_rooms have of a route.
create table if not exists atelier_desk.drawn(
  sha text primary key check(length(sha)=12), -- of the file
  id text not null references atelier_desk.submissions on delete cascade,
  d jsonb not null,
  pieces bytea[] not null);
create index if not exists drawn_id on atelier_desk.drawn(id);
alter table atelier_desk.drawn enable row level security;

-- The account that syncs takes them away again.
do $$ begin
  if exists(select from pg_roles where rolname='atelier_sync') then
    grant select,delete on atelier_desk.drawn to atelier_sync;
  end if;
end $$;
commit;

select count(*) as drawn_tables from pg_tables where schemaname='atelier_desk' and tablename='drawn';
