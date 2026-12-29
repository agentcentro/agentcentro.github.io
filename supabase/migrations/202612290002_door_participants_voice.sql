-- The roster is independent of message retention. Public clients only get speaker UUIDs.
create function prestige_account.door_roster(roster jsonb)
returns table(player text, username text, speaker uuid, status text)
language sql stable set search_path=pg_catalog,prestige_account as $$
  select a.id,a.username,a.speaker,
    case when a.is_guest then 'Guest'
      when a.id <> 'ZV5V-WFSC-V2MD-9T4N' and lower(roster->>a.id)=lower(a.username) then 'Approved'
      else 'Waiting' end
  from accounts a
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
  excluded constant text := 'ZV5V-WFSC-V2MD-9T4N';
begin
  -- Even a future roster entry must not grant Hanah private access. Keep explicit bans.
  if jsonb_typeof(q->'roster'->excluded)='string' then
    q := jsonb_set(q,'{roster}',(q->'roster')-excluded);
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
      case when v.player=excluded and r.name='hanah' and v.status<>'Guest'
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

-- Short-lived WebRTC rendezvous. Media never passes through the database.
create table prestige_account.voice_calls (
  call_id uuid primary key default gen_random_uuid(),
  player text unique not null references prestige_account.accounts(id) on delete cascade,
  session_hash text not null references prestige_account.sessions(hash) on delete cascade,
  expires timestamptz not null,
  muted boolean not null
);
create table prestige_account.voice_signals (
  sender uuid references prestige_account.voice_calls(call_id) on delete cascade,
  receiver uuid references prestige_account.voice_calls(call_id) on delete cascade,
  description jsonb not null,
  primary key(sender,receiver)
);
revoke all on prestige_account.voice_calls,prestige_account.voice_signals from public,anon,authenticated,service_role;

create function public.prestige_voice(q jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,prestige_account as $$
declare
  actor text;
  me uuid := (q->>'call')::uuid;
  dest uuid := (q->>'to')::uuid;
  op text := q->>'op';
  room jsonb;
begin
  select id into actor from sessions where hash=q->>'hash' and expires>now();
  if not found then return '{"status":401}'; end if;
  if op='leave' then
    delete from voice_calls where call_id=me and session_hash=q->>'hash';
    return '{"status":200}';
  end if;
  if jsonb_typeof(q->'roster') is distinct from 'object' then return '{"status":503}'; end if;
  if not exists(select from door_roster(q->'roster') r where r.player=actor and r.status='Approved')
     or exists(select from door_mutes where player=actor) then
    delete from voice_calls where player=actor;
    return '{"status":403}';
  end if;
  delete from voice_calls c where c.expires<=now() or not exists (
    select from sessions s join door_roster(q->'roster') r on r.player=s.id
    where s.hash=c.session_hash and s.expires>now() and r.status='Approved'
      and not exists(select from door_mutes where player=c.player)
  );
  if op='join' then
    insert into voice_calls(player,session_hash,expires,muted)
      values(actor,q->>'hash',now()+interval '35 seconds',true)
      on conflict(player) do nothing returning call_id into me;
    if not found then return '{"status":409}'; end if;
  elsif op in ('poll','signal') then
    update voice_calls set expires=now()+interval '35 seconds',
      muted=coalesce((q->>'muted')::boolean,muted)
      where call_id=me and session_hash=q->>'hash';
    if not found then return '{"status":410}'; end if;
    if op='signal' then
      if dest=me or not exists(select from voice_calls where call_id=dest) then return '{"status":404}'; end if;
      if (q#>>'{description,type}') is distinct from (case when me<dest then 'offer' else 'answer' end)
        then return '{"status":400}'; end if;
      insert into voice_signals values(me,dest,q->'description') on conflict do nothing;
      return '{"status":200}';
    end if;
  else return '{"status":400}'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('call',c.call_id,'speaker',a.speaker,
    'username',a.username,'muted',c.muted,'description',s.description) order by c.call_id),'[]')
    into room from voice_calls c join accounts a on a.id=c.player
    left join voice_signals s on s.sender=c.call_id and s.receiver=me where c.call_id<>me;
  return jsonb_build_object('status',200,'data',jsonb_build_object('call',me,'peers',room));
end $$;
revoke all on function public.prestige_voice(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_voice(jsonb) to service_role;
