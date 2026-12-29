-- The public pages say when a visitor sent something in, and no longer when it was let in. `sent` was in the table
-- from the start; this only lets the view show it. Nothing that exists is changed, and running this again changes
-- nothing. 003-desk.sql has the same view, for a new database. NEXT.md says how to undo it.
create or replace view atelier_desk.listed with (security_invoker=true) as
  select id,chapter,kind,played,listed,sha,body,
    d->'entry' as entry,d->>'sender' as sender,d->>'video' as video,sent
  from atelier_desk.submissions where stage='listed';

select count(*) as sent_columns from information_schema.columns
where table_schema='atelier_desk' and table_name='listed' and column_name='sent';
