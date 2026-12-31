begin;
set local lock_timeout='5s';

-- Restrict cleanup to a confirmed shutdown, including on hosts with safeupdate.
create or replace function public.prestige_door(q jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,prestige_account as $$
declare
  changing boolean := q->>'op'='set_voice';
  result jsonb;
  enabled boolean;
begin
  if changing then
    if jsonb_typeof(q->'enabled') is distinct from 'boolean' then return '{"status":400}'; end if;
    q := jsonb_set(q,'{op}','"read"');
  end if;
  result := door_with_participants(q);
  if result#>>'{data,speaker}' is null then return result; end if;
  if changing then
    -- isOwner comes from the session's account, never the request body.
    if result#>>'{data,isOwner}' is distinct from 'true' then return '{"status":403}'; end if;
    update door_settings set voice_enabled=(q->>'enabled')::boolean
      where singleton returning voice_enabled into enabled;
    if not enabled then
      delete from voice_calls where exists (
        select 1 from door_settings where singleton and not voice_enabled
      );
    end if;
  else
    select voice_enabled into enabled from door_settings where singleton;
  end if;
  return jsonb_set(result,'{data,voiceEnabled}',to_jsonb(coalesce(enabled,false)));
end $$;

update prestige_account.door_settings set voice_enabled=false where singleton;
delete from prestige_account.voice_calls where exists (
  select 1 from prestige_account.door_settings where singleton and not voice_enabled
);
commit;
