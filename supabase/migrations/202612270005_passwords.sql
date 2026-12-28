-- The generated PIN stays valid. Passwords share the same failure counter.
alter table prestige_account.accounts add column password_verifier text;

create or replace function public.prestige_account_request(q jsonb)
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
    delete from sessions where expires<=now();
    insert into sessions values(q->>'hash',member_id,now()+interval '30 days');
    return jsonb_build_object('status',200,'data',jsonb_build_object('username',person.username));
  end if;

  return '{"status":404}';
end $$;
revoke all on function public.prestige_account_request(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_account_request(jsonb) to service_role;

-- Verify the actual account behind a browser session without loading chat.
create or replace function public.prestige_session(q jsonb)
returns jsonb language sql stable security definer
set search_path = pg_catalog, prestige_account as $$
  select coalesce((
    select jsonb_build_object('status',200,'data',jsonb_build_object(
      'id',a.id,'username',a.username,'hasPassword',a.password_verifier is not null,
      'expires',floor(extract(epoch from s.expires)*1000)
    ))
    from sessions s join accounts a on a.id=s.id
    where s.hash=q->>'hash' and s.expires>now()
  ), '{"status":401}'::jsonb)
$$;
revoke all on function public.prestige_session(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_session(jsonb) to service_role;
