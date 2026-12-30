begin;
set local lock_timeout='5s';

create table prestige_account.door_settings (
  singleton boolean primary key default true check (singleton),
  voice_enabled boolean not null default false
);
insert into prestige_account.door_settings default values;
revoke all on prestige_account.door_settings from public,anon,authenticated,service_role;

-- Preserve the existing session, moderation and Meeting-corridor checks.
alter function public.prestige_door(jsonb) rename to door_with_participants;
alter function public.door_with_participants(jsonb) set schema prestige_account;
alter function public.prestige_voice(jsonb) set schema prestige_account;
revoke all on function prestige_account.door_with_participants(jsonb),
  prestige_account.prestige_voice(jsonb) from public,anon,authenticated,service_role;

create function public.prestige_door(q jsonb)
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
    if not enabled then delete from voice_calls; end if;
  else
    select voice_enabled into enabled from door_settings where singleton;
  end if;
  return jsonb_set(result,'{data,voiceEnabled}',to_jsonb(coalesce(enabled,false)));
end $$;

create function public.prestige_voice(q jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,prestige_account as $$
begin
  -- Serialize shutdown with in-flight calls so no join can outlive the switch.
  perform 1 from door_settings where singleton and voice_enabled for share;
  if not found then return '{"status":403,"data":{"code":"voice_disabled"}}'; end if;
  return prestige_account.prestige_voice(q);
end $$;
revoke all on function public.prestige_voice(jsonb), public.prestige_door(jsonb)
  from public,anon,authenticated;
grant execute on function public.prestige_voice(jsonb), public.prestige_door(jsonb) to service_role;
commit;
