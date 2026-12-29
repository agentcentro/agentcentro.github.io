begin;
set local lock_timeout='5s';

-- This exception is scoped to Door. It never updates clan membership.
create function prestige_account.door_access_roster(roster jsonb)
returns jsonb language sql stable set search_path=pg_catalog,prestige_account as $$
  select case when jsonb_typeof(roster)='object' then roster || coalesce((
    select jsonb_build_object(a.id,a.username)
    from accounts a
    where a.id='ZV5V-WFSC-V2MD-9T4N' and a.special_role='hanah' and not a.is_guest
      and roster->a.id is distinct from 'null'::jsonb
      and not exists(select from door_blocks b where b.player=a.id)
      and not exists(select from clan_decisions d where d.player=a.id)
  ),'{}'::jsonb) else roster end
$$;
revoke all on function prestige_account.door_access_roster(jsonb) from public,anon,authenticated,service_role;

-- The roster is independent of message retention. Public clients only get speaker UUIDs.
create or replace function prestige_account.door_roster(roster jsonb)
returns table(player text, username text, speaker uuid, status text)
language sql stable set search_path=pg_catalog,prestige_account as $$
  select a.id,a.username,a.speaker,
    case when a.is_guest then 'Guest'
      when lower(access.list->>a.id)=lower(a.username) then 'Approved'
      else 'Waiting' end
  from accounts a cross join (select door_access_roster(roster) as list) access
  where roster->a.id is distinct from 'null'::jsonb
    and not exists(select from door_blocks b where b.player=a.id)
    and not exists(select from clan_decisions d where d.player=a.id)
$$;
revoke all on function prestige_account.door_roster(jsonb) from public,anon,authenticated,service_role;

create or replace function public.prestige_door(q jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,prestige_account as $$
declare
  result jsonb;
  extra jsonb;
  hanah_id constant text := 'ZV5V-WFSC-V2MD-9T4N';
begin
  if jsonb_typeof(q->'roster')='object' then
    q := jsonb_set(q,'{roster}',door_access_roster(q->'roster'));
  end if;
  result := prestige_account.prestige_door(q);
  if result#>>'{data,speaker}' is null then return result; end if;

  with visible as (
    select r.*,a.special_role,p.version,
      exists(select from sessions s where s.id=r.player and s.active_until>now() and s.expires>now()) as online
    from door_roster(q->'roster') r join accounts a on a.id=r.player
    left join door_profiles p on p.player=r.player
    where result#>>'{data,topic}'='general' or r.status='Approved'
  )
  select jsonb_build_object(
    'participants',coalesce(jsonb_agg(jsonb_build_object(
      'speaker',v.speaker,'username',v.username,'profileId',v.version,'status',v.status,
      'isOwner',v.player='3EPE-A88B-HUHY-2JP2',
      'isCoOwner',v.player='K22A-5T26-P5VJ-D9EE' and v.status<>'Guest'
    ) order by v.speaker),'[]'),
    'online',coalesce(jsonb_agg(v.speaker) filter(where v.online),'[]'),
    'specialRoles',coalesce(jsonb_object_agg(v.speaker,jsonb_build_object('label',r.label,'icon',r.icon) ||
      case when v.player=hanah_id and r.name='hanah' and v.status<>'Guest'
        then '{"section":"hanah"}'::jsonb else '{}'::jsonb end) filter(where r.name is not null),'{}'),
    'participantProfiles',coalesce((
      select jsonb_object_agg(p.version,jsonb_build_object('avatar',p.avatar,'displayName',p.display_name))
      from visible u join door_profiles p on p.player=u.player
      where not (coalesce(q->'knownProfiles','[]') ? p.version::text)
        and not (coalesce(q->'knownAvatars','[]') ? p.version::text)
        and not ((result#>'{data,profiles}') ? p.version::text)
    ),'{}')
  ) into extra from visible v left join special_roles r on r.name=v.special_role;
  return jsonb_set(result,'{data}',(result->'data') || extra);
end $$;

commit;
