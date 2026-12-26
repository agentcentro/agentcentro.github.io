-- Only the Edge Function may call this RPC. No browser access to the tables.
create schema if not exists prestige_account;
revoke all on schema prestige_account from public, anon, authenticated;
create table prestige_account.accounts (
  id text primary key, username text not null, verifier text not null,
  created timestamptz default now(), failures int default 0,
  retry timestamptz
);
create table prestige_account.sessions (
  hash text primary key, id text references prestige_account.accounts, expires timestamptz not null
);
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
  if action in ('register','login') then
    if action='login' then
      select * into person from accounts where id=member_id for update;
      if not found then return '{"status":401}'; end if;
      if person.retry>now() then return '{"status":429}'; end if;
      if person.verifier is distinct from q->>'verifier' then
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
