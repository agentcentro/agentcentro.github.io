-- Run as a single transaction. Each session has the same fixed 30-day
-- lifetime, so the earliest unexpired expiry identifies the first sign-in.
lock table prestige_account.sessions in share row exclusive mode;
delete from prestige_account.sessions where expires<=now();
with ranked as (
  select hash,row_number() over (partition by id order by expires,hash) as position
  from prestige_account.sessions
)
delete from prestige_account.sessions s using ranked r
where s.hash=r.hash and r.position>1;
create unique index one_session_per_player on prestige_account.sessions(id);

-- Preserve the public registration wrapper and check credentials before
-- revealing a conflict. Login and invite redemption lock the same player.
create or replace function prestige_account.prestige_account_request(q jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,prestige_account as $$
declare
  action text := q->>'action';
  member_id text := q->>'id';
  person prestige_account.accounts%rowtype;
begin
  if action = 'logout' then
    delete from sessions where hash=q->>'hash';
    return jsonb_build_object('status',200);
  end if;
  if action='password' then
    select a.* into person from accounts a join sessions s on s.id=a.id
      where a.id=member_id and s.hash=q->>'hash' and s.expires>now()
      for update of a,s;
    if not found then return '{"status":401}'; end if;
    if person.password_verifier is not null then return '{"status":409}'; end if;
    if coalesce(q->>'verifier','') !~ '^[0-9a-f]{64}$' then return '{"status":400}'; end if;
    update accounts set password_verifier=q->>'verifier' where id=member_id;
    delete from sessions where id=member_id and hash<>q->>'hash';
    delete from invites where id=member_id;
    return '{"status":200,"data":{"hasPassword":true}}';
  end if;
  if action in ('register','login') then
    if action='login' then
      select * into person from accounts where id=member_id for update;
      if not found then return '{"status":401}'; end if;
      if person.retry>now() then return '{"status":429}'; end if;
      if q->>'verifier' is null or
        (case when q->>'credential'='password' then person.password_verifier else person.verifier end)
        is distinct from q->>'verifier' then
        update accounts set failures=failures+1,
          retry=case when failures>=4 then now()+interval '15 minutes'*power(2,least(7,failures-4)) end
          where id=member_id;
        return jsonb_build_object('status',case when person.failures>=4 then 429 else 401 end);
      end if;
      update accounts set failures=0,retry=null where id=member_id;
    else
      if (select count(*) from accounts where created>now()-interval '1 minute')>=30 then
        return '{"status":429}';
      end if;
      insert into accounts(id,username,verifier)
        values(member_id,q->>'username',q->>'verifier')
        on conflict do nothing returning * into person;
      if not found then return '{"status":409}'; end if;
    end if;
    delete from sessions where id=member_id and expires<=now();
    if exists(select from sessions where id=member_id) then return '{"status":423}'; end if;
    insert into sessions(hash,id,expires) values(q->>'hash',member_id,now()+interval '30 days');
    return jsonb_build_object('status',200,'data',jsonb_build_object('username',person.username));
  end if;

  return '{"status":404}';
end $$;
revoke all on function prestige_account.prestige_account_request(jsonb) from public,anon,authenticated,service_role;

create or replace function public.prestige_redeem(q jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog,prestige_account as $$
declare
  account_id text;
  player text;
begin
  -- The Edge Function needs the verified ID to derive the PIN verifier.
  if not (q ? 'id') then
    select id into account_id from invites where hash=q->>'invite' and expires>now();
    if not found then return '{"status":401}'; end if;
    return jsonb_build_object('status',200,'data',jsonb_build_object('id',account_id));
  end if;

  perform 1 from accounts where id=q->>'id' for update;
  if not found then return '{"status":401}'; end if;
  perform 1 from invites where hash=q->>'invite' and id=q->>'id' and expires>now() for update;
  if not found then return '{"status":401}'; end if;
  delete from sessions where id=q->>'id' and expires<=now();
  if exists(select from sessions where id=q->>'id') then return '{"status":423}'; end if;

  -- Consume and sign in atomically. Concurrent requests cannot reuse the link.
  delete from invites where hash=q->>'invite' and id=q->>'id' and expires>now()
    returning id into account_id;
  if not found then return '{"status":401}'; end if;
  update accounts set verifier=q->>'verifier', failures=0, retry=null
    where id=account_id returning username into player;
  insert into sessions(hash,id,expires) values(q->>'hash',account_id,now()+interval '30 days');
  return jsonb_build_object('status',200,'data',jsonb_build_object('username',player));
end $$;
revoke all on function public.prestige_redeem(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_redeem(jsonb) to service_role;
