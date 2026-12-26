-- Explanations in English, by the Chinese sentence. The sync brings them, also for what visitors sent in, which it may
-- not change. Nothing that exists is changed, and running this again changes nothing. NEXT.md says how to undo it.
begin;
create table if not exists atelier_next.words(
  zh text not null, -- the way next-words.ts writes it down
  en text not null);
-- A sentence can be longer than what an index takes.
create unique index if not exists words_zh on atelier_next.words(md5(zh));
alter table atelier_next.words enable row level security;

do $$ begin
  if exists(select from pg_roles where rolname='atelier_sync') then
    grant select,insert,update,delete on atelier_next.words to atelier_sync;
  end if;
end $$;
commit;

select count(*) as words_tables from pg_tables where schemaname='atelier_next' and tablename='words';
