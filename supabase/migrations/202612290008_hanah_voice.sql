begin;
set local lock_timeout='5s';

-- Only Hanahx can use voice from General. The separate text-room guard
-- and all session, Guest, mute, ban and voice-switch checks stay in place.
do $migration$
declare
  original text := pg_get_functiondef('prestige_account.prestige_voice(jsonb)'::regprocedure);
  updated text;
begin
  if regexp_count(original,'a.special_role=''hanah''')<>2 then
    raise exception 'Unexpected voice membership checks';
  end if;
  execute replace(original,$old$a.special_role='hanah'$old$,
    $new$a.special_role='hanah' and a.id<>'ZV5V-WFSC-V2MD-9T4N'$new$);

  original := pg_get_functiondef('prestige_account.door_with_participants(jsonb)'::regprocedure);
  updated := replace(original,$old$then '{"section":"hanah"}'::jsonb$old$,
    $new$then case when v.player=hanah_id then '{"section":"hanah","voiceFromGeneral":true}'::jsonb
      else '{"section":"hanah"}'::jsonb end$new$);
  if updated=original then raise exception 'Unexpected Hanah badge'; end if;
  execute updated;
end $migration$;
commit;
