-- What visitors send in to the new site: changed files and leads. Nobody but the sender and the
-- reviewers sees any of it until a reviewer lets it in. It has a schema of its own, because the sync
-- command rewrites the tables of atelier_next: here it can neither overwrite nor remove anything.
-- Nothing that exists is changed, and running this again changes nothing. NEXT.md says how to undo it.
begin;
create schema if not exists atelier_desk;
revoke all on schema atelier_desk from public;

-- One row, the main switch. off: the site is what it was without all this. open: people can sign in and
-- send. paused: like open, but nothing new is taken.
create table if not exists atelier_desk.state(
  singleton boolean primary key default true check(singleton),
  mode text not null default 'off' check(mode in ('off','paused','open')));
insert into atelier_desk.state default values on conflict do nothing;

create table if not exists atelier_desk.submissions(
  id text primary key check(id ~ '^[0-9][a-z0-9-]{3,79}$'),
  owner text not null, -- the account, in atelier.accounts
  agent text, -- the program, in atelier.agents, when it was sent with a token of that account
  kind text not null check(kind in ('tas','lead')),
  -- waiting for a reviewer, returned with a reason, listed on the site, or withdrawn by its owner
  stage text not null default 'waiting' check(stage in ('waiting','returned','listed','withdrawn')),
  played boolean not null default false, -- went from start to finish in the real game
  chapter text not null,
  rev integer not null default 1, -- goes up with every change: a decision names the one it was made on
  sent timestamptz not null default now(), -- the last time
  listed timestamptz,
  d jsonb not null, -- what was written, and what the site worked out from the file
  log jsonb not null default '[]', -- who did what when, reasons included
  sha text check(length(sha)=64),
  body bytea check(octet_length(body)<=200000), -- the file, gzip
  check((stage='listed')=(listed is not null)),
  check(played=false or (kind='tas' and stage='listed')));
create index if not exists submission_owner on atelier_desk.submissions(owner);
create index if not exists submission_stage on atelier_desk.submissions(stage);

-- Everything the public pages may read.
create or replace view atelier_desk.listed with (security_invoker=true) as
  select id,chapter,kind,played,listed,sha,body,
    d->'entry' as entry,d->>'sender' as sender,d->>'video' as video,sent
  from atelier_desk.submissions where stage='listed';

-- Supabase can serve tables over its own API. With row security on and no policy it returns nothing.
alter table atelier_desk.state enable row level security;
alter table atelier_desk.submissions enable row level security;

-- The account that makes backups and notes down what was played (see scripts/next-online.ts) reads
-- everything here. It can turn the switch and move a submission along, but it can not add or delete one
-- or change what somebody wrote.
do $$ begin
  if exists(select from pg_roles where rolname='atelier_sync') then
    grant usage on schema atelier_desk to atelier_sync;
    grant select on atelier_desk.state,atelier_desk.submissions,atelier_desk.listed to atelier_sync;
    grant update(mode) on atelier_desk.state to atelier_sync;
    grant update(stage,played,rev,listed,log) on atelier_desk.submissions to atelier_sync;
  end if;
end $$;
commit;

-- 16 old tables, 9 new ones, 2 of these, and the switch is off.
select count(*) filter(where schemaname='atelier') as old_tables,
  count(*) filter(where schemaname='atelier_next') as new_tables,
  count(*) filter(where schemaname='atelier_desk') as desk_tables,
  (select mode from atelier_desk.state) as mode
from pg_tables;
