begin;
set local lock_timeout='5s';

-- Keep the existing column name for clients and moderation operations.
alter table prestige_account.door_images
  drop constraint door_images_jpeg_check,
  add constraint door_images_jpeg_check check (
    (length(jpeg)<=196631 and jpeg like 'data:image/jpeg;base64,%') or
    (length(jpeg)<=2796226 and jpeg like 'data:image/gif;base64,R0lGOD%')
  );

-- Limit uncached image data to 3 MiB per response. Subsequent reads
-- supply knownImages and pick up the next batch, newest first.
do $migration$
declare
  original text := replace(pg_get_functiondef('prestige_account.prestige_door(jsonb)'::regprocedure),chr(13),'');
  updated text;
begin
  updated := replace(original,
    replace($old$from door_images i join recent r on r.seq=i.message
      where not (coalesce(q->'knownImages','[]'::jsonb) ? i.message::text)$old$,chr(13),''),
    $new$from (
        select d.message,d.jpeg,sum(octet_length(d.jpeg)) over(order by d.message desc) as total_bytes
        from door_images d join recent r on r.seq=d.message
        where not (coalesce(q->'knownImages','[]'::jsonb) ? d.message::text)
      ) i where i.total_bytes<=3145728$new$);
  if updated=original then raise exception 'Door image query has changed'; end if;
  execute updated;
end $migration$;
commit;
