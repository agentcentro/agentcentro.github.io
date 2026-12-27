-- Verify the actual account behind a browser session without loading chat.
create function public.prestige_session(q jsonb)
returns jsonb language sql stable security definer
set search_path = pg_catalog, prestige_account as $$
  select coalesce((
    select jsonb_build_object('status',200,'data',jsonb_build_object(
      'id',a.id,'username',a.username,'expires',floor(extract(epoch from s.expires)*1000)
    ))
    from sessions s join accounts a on a.id=s.id
    where s.hash=q->>'hash' and s.expires>now()
  ), '{"status":401}'::jsonb)
$$;
revoke all on function public.prestige_session(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_session(jsonb) to service_role;
