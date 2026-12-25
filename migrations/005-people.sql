-- Whose name stands on what the maintainers put on the site, who asked to become an administrator, and the
-- accounts nobody can change from a page. Nothing that exists is changed, and running this again changes
-- nothing. The command `people` fills the first and the last of them. NEXT.md says how to undo it.
begin;
-- What is written before " with " in a credit, and the account of that person. Never the credits of what a
-- visitor sent in: that belongs to whoever sent it, whatever is written there.
create table if not exists atelier_desk.names(
  name text primary key check(name=btrim(name) and name<>''),
  account text not null); -- in atelier.accounts
create unique index if not exists name_written on atelier_desk.names(lower(name));
create index if not exists name_account on atelier_desk.names(account);
-- They look after the other accounts, and see what went wrong on the server.
create table if not exists atelier_desk.keepers(account text primary key);
create table if not exists atelier_desk.asks(
  id text primary key,
  account text not null,
  why text not null,
  asked timestamptz not null default now(),
  stage text not null default 'waiting' check(stage in ('waiting','granted','refused')),
  by text, -- the administrator who decided
  answer text, -- the reason, for a refusal
  decided timestamptz,
  check((stage='waiting')=(decided is null)));
create unique index if not exists ask_waiting on atelier_desk.asks(account) where stage='waiting';
create index if not exists ask_account on atelier_desk.asks(account,asked);

alter table atelier_desk.names enable row level security;
alter table atelier_desk.keepers enable row level security;
alter table atelier_desk.asks enable row level security;

-- The account that makes backups reads them, no more.
do $$ begin
  if exists(select from pg_roles where rolname='atelier_sync') then
    grant select on atelier_desk.names,atelier_desk.keepers,atelier_desk.asks to atelier_sync;
  end if;
end $$;
commit;

select count(*) as people_tables from pg_tables
where schemaname='atelier_desk' and tablename in ('names','keepers','asks');
