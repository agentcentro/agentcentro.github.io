-- These decisions override the static approval file immediately.
create table prestige_account.clan_decisions (
  player text primary key references prestige_account.accounts(id),
  username text not null,
  state text not null check (state in ('Rejected','BANNED!')),
  decided timestamptz not null default now(),
  check (player <> '3EPE-A88B-HUHY-2JP2')
);
revoke all on prestige_account.clan_decisions from public,anon,authenticated;
create index banned_clan_names on prestige_account.clan_decisions(lower(username))
  where state='BANNED!';

-- Keep the existing PIN/password logic private behind the registration check.
alter function public.prestige_account_request(jsonb) set schema prestige_account;
revoke all on function prestige_account.prestige_account_request(jsonb) from public,anon,authenticated,service_role;

create function public.prestige_account_request(q jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,prestige_account as $$
begin
  if q->>'action'='register' and exists(
    select from clan_decisions where state='BANNED!' and lower(username)=lower(q->>'username')
  ) then return '{"status":403}'; end if;
  return prestige_account.prestige_account_request(q);
end $$;
revoke all on function public.prestige_account_request(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_account_request(jsonb) to service_role;

create function public.prestige_clan(q jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,prestige_account as $$
declare
  owner_id constant text := '3EPE-A88B-HUHY-2JP2';
  actor text;
  target_id text := q->>'target';
  target_name text;
  op text := q->>'op';
  roster jsonb := q->'roster';
  members jsonb;
begin
  if q->>'action'='decisions' then
    return jsonb_build_object('status',200,'data',jsonb_build_object('decisions',
      (select coalesce(jsonb_agg(jsonb_build_object('id',player,'state',state)),'[]') from clan_decisions)));
  end if;
  select s.id into actor from sessions s
    where s.hash=q->>'hash' and s.expires>now() for share;
  if not found then return '{"status":401}'; end if;
  if actor is distinct from owner_id or target_id=owner_id then return '{"status":403}'; end if;
  if jsonb_typeof(roster) is distinct from 'object' then return '{"status":503}'; end if;
  if op in ('ban','remove') then
    select username into target_name from accounts where id=target_id for update;
    if not found then return '{"status":404}'; end if;
    if roster->target_id='null'::jsonb then return '{"status":409}'; end if;
    insert into clan_decisions(player,username,state)
      values(target_id,target_name,case when op='ban' then 'BANNED!' else 'Rejected' end)
      on conflict(player) do nothing;
    if not found then return '{"status":409}'; end if;
    -- Door already checks this table on every read and write.
    insert into door_blocks(player,decision)
      values(target_id,case when op='ban' then 'ban' else 'reject' end)
      on conflict(player) do update set decision=excluded.decision,decided=now()
        where door_blocks.decision='reject';
    delete from invites where id=target_id;
  elsif op is distinct from 'list' then return '{"status":400}';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.id,'username',a.username,
    'status',case when lower(roster->>a.id)=lower(a.username) then 'Approved' else 'Waiting' end
  ) order by lower(a.username),a.created desc),'[]') into members
  from accounts a where a.id<>owner_id
    and roster->a.id is distinct from 'null'::jsonb
    and not exists(select from clan_decisions d where d.player=a.id)
    and not (a.username ~ '^(Pixel|Moss|Echo|Nova|Ghost|Lucky|Cloud|Orbit)_[A-Z0-9]{4}$'
      and split_part(a.username,'_',2)=left(a.id,4)
      and exists(select from door_blocks b where b.player=a.id));
  return jsonb_build_object('status',200,'data',jsonb_build_object('members',members));
end $$;
revoke all on function public.prestige_clan(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_clan(jsonb) to service_role;
