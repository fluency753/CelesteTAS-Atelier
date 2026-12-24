-- Tables of the new site. The old tables in schema atelier are neither read nor changed here.
-- Running this again changes nothing.
begin;
create schema if not exists atelier_next;
revoke all on schema atelier_next from public;

-- One row. rev goes up whenever something a visitor can see changes.
create table if not exists atelier_next.state(
  singleton boolean primary key default true check(singleton),
  rev integer not null default 0,
  checked timestamptz, -- last good look at the official repository
  tried timestamptz,   -- last look, good or not
  head text,           -- its newest commit then
  error text,
  synced timestamptz);
insert into atelier_next.state default values on conflict do nothing;

-- The official version of each chapter: today, every change of its timing, and every version as room
-- fingerprints. The files are not here; they are fetched from GitHub by commit.
create table if not exists atelier_next.official(
  chapter text primary key, now jsonb not null, steps jsonb not null, history jsonb not null);
-- Our versions of each chapter, and what the real game said about the official one.
create table if not exists atelier_next.chapters(id text primary key, d jsonb not null);
-- One place that saves frames, or might: brief is what lists show, d is the rest.
create table if not exists atelier_next.entries(
  id text primary key, chapter text not null, status text not null check(status in ('verified','unverified','lead')),
  brief jsonb not null, d jsonb not null);
create index if not exists entry_chapter on atelier_next.entries(chapter);
-- .tas files, by SHA-256.
create table if not exists atelier_next.files(
  sha text primary key check(length(sha)=64), chapter text, name text not null, body bytea not null);
create unique index if not exists file_short on atelier_next.files(left(sha,12));
-- Routes: which version, and which piece belongs to which room. The pieces are gzip, one per visit.
create table if not exists atelier_next.tracks(sha text primary key check(length(sha)=12), chapter text not null, d jsonb not null);
create index if not exists track_chapter on atelier_next.tracks(chapter);
create table if not exists atelier_next.track_rooms(
  sha text not null references atelier_next.tracks on delete cascade, n integer not null, body bytea not null, primary key(sha,n));
create table if not exists atelier_next.maps(
  chapter text not null, room text not null, sha text not null check(length(sha)=12), body bytea not null, primary key(chapter,room));
create index if not exists map_sha on atelier_next.maps(sha);
-- What each sync changed.
create table if not exists atelier_next.syncs(id integer generated always as identity primary key, time timestamptz not null default now(), d jsonb not null);

-- Supabase can serve tables over its own API. With row security on and no policy it returns nothing.
alter table atelier_next.state enable row level security;
alter table atelier_next.official enable row level security;
alter table atelier_next.chapters enable row level security;
alter table atelier_next.entries enable row level security;
alter table atelier_next.files enable row level security;
alter table atelier_next.tracks enable row level security;
alter table atelier_next.track_rooms enable row level security;
alter table atelier_next.maps enable row level security;
alter table atelier_next.syncs enable row level security;
commit;
