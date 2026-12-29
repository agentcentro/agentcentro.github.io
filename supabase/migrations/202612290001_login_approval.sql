-- Keep every existing session. Only the index that prohibits a second one goes away.
begin;
set local lock_timeout='5s';
drop index if exists prestige_account.one_session_per_player;
create index if not exists player_sessions_by_expiry on prestige_account.sessions(id,expires);
create index if not exists verification_name on prestige_account.accounts(lower(username));

create table prestige_account.login_requests (
  request_id uuid primary key default gen_random_uuid(),
  player text not null references prestige_account.accounts(id) on delete cascade,
  device text not null,
  ticket text not null unique,
  code text not null,
  requested timestamptz not null default now(),
  expires timestamptz not null default now()+interval '5 minutes',
  state text not null default 'pending' check(state in ('pending','approved','denied','used')),
  blocked_until timestamptz
);
revoke all on prestige_account.login_requests from public,anon,authenticated,service_role;
create index on prestige_account.login_requests(player,requested);
create index on prestige_account.login_requests(expires);

create function public.prestige_verify(q jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,prestige_account as $$
declare
  op text := q->>'op';
  player_id text;
  matches text[];
  item login_requests%rowtype;
  name text;
begin
  if op='start' then
    select array_agg(id) into matches from accounts where lower(username)=lower(q->>'username')
      and (q->>'id' is null or id=q->>'id');
    if cardinality(matches)>1 then return '{"status":409}'; end if;
    player_id:=matches[1];
    perform 1 from accounts where id=player_id for update;
    if not found then return '{"status":404}'; end if;
    delete from login_requests where expires<now()-interval '1 hour' and coalesce(blocked_until,now())<=now();
    if exists(select from login_requests where player=player_id and device=q->>'device' and blocked_until>now()) then
      return '{"status":403}';
    end if;
    if not exists(select from sessions where id=player_id and expires>now()) then return '{"status":404}'; end if;
    if exists(select from login_requests where player=player_id and device=q->>'device' and expires>now()
        and state in ('pending','approved')) or
       (select count(*) from login_requests where player=player_id and requested>now()-interval '5 minutes')>=5
      then return '{"status":429}'; end if;
    insert into login_requests(player,device,ticket,code)
      values(player_id,q->>'device',q->>'ticket',q->>'code') returning * into item;
    return jsonb_build_object('status',200,'data',jsonb_build_object('code',item.code,'expires',item.expires));
  end if;

  if op in ('inbox','answer') then
    select id into player_id from sessions where hash=q->>'hash' and id=q->>'id' and expires>now();
    if not found then return '{"status":401}'; end if;
    if op='inbox' then
      select * into item from login_requests where player=player_id and state='pending' and expires>now()
        order by requested limit 1;
      if not found then return '{"status":200,"data":{}}'; end if;
      return jsonb_build_object('status',200,'data',jsonb_build_object(
        'request',item.request_id,'code',item.code,'expires',item.expires));
    end if;
    update login_requests set state=case when (q->>'allow')::boolean then 'approved' else 'denied' end,
      blocked_until=case when not (q->>'allow')::boolean then now()+interval '72 hours' end
      where player=player_id and request_id=(q->>'request')::uuid and state='pending' and expires>now();
    if not found then return '{"status":410}'; end if;
    return '{"status":200,"data":{}}';
  end if;

  if op='poll' then
    select * into item from login_requests where ticket=q->>'ticket' and device=q->>'device' for update;
    if not found or item.state='used' then return '{"status":410}'; end if;
    if item.state='denied' then return '{"status":403}'; end if;
    if item.expires<=now() then return '{"status":410}'; end if;
    if item.state='pending' then return '{"status":202,"data":{}}'; end if;
    update login_requests set state='used' where request_id=item.request_id;
    insert into sessions(hash,id,expires) values(q->>'hash',item.player,now()+interval '30 days');
    select username into name from accounts where id=item.player;
    return jsonb_build_object('status',200,'data',jsonb_build_object('id',item.player,'username',name));
  end if;
  return '{"status":400}';
end $$;
revoke all on function public.prestige_verify(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_verify(jsonb) to service_role;

-- PIN recovery only when there is no active session. The existing registration,
-- PIN throttling and explicit per-token logout logic stay in place.
alter function prestige_account.prestige_account_request(jsonb) rename to account_pin_request;
create function prestige_account.prestige_account_request(q jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,prestige_account as $$
begin
  if q->>'action'='password' or q->>'credential'='password' then return '{"status":404}'; end if;
  if q->>'action'='login' and exists(select from login_requests
    where player=q->>'id' and device=q->>'device' and blocked_until>now()) then return '{"status":403}'; end if;
  return prestige_account.account_pin_request(q);
end $$;
revoke all on function prestige_account.prestige_account_request(jsonb) from public,anon,authenticated,service_role;
commit;
