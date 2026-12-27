-- Only provision links privately for verified existing accounts. No client can
-- issue an invitation or choose the account that an invitation signs in.
create table prestige_account.invites (
  hash text primary key,
  id text unique not null references prestige_account.accounts(id) on delete cascade,
  expires timestamptz not null
);
revoke all on prestige_account.invites from public, anon, authenticated;

create function public.prestige_redeem(q jsonb)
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
