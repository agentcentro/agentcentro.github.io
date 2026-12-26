-- Only the Edge Function may call this RPC. No browser access to the tables.
create schema if not exists prestige_door;
revoke all on schema prestige_door from public, anon, authenticated;
create table prestige_door.accounts (
  id text primary key, username text not null, verifier text not null,
  created timestamptz default now(), failures int default 0,
  retry timestamptz, last_post timestamptz, approved boolean default false
);
create table prestige_door.sessions (
  hash text primary key, id text references prestige_door.accounts, expires timestamptz not null
);
create table prestige_door.messages (
  seq bigint generated always as identity primary key, room text not null,
  username text not null, body text not null, sent bigint not null
);
create index on prestige_door.messages(room,seq);
create table prestige_door.denied (id text primary key, decision text not null);

create or replace function public.prestige_door_request(q jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,prestige_door as $$
declare
  action text := q->>'action';
  member_id text := q->>'id';
  roster jsonb := q->'roster';
  person prestige_door.accounts%rowtype;
  label text;
  results jsonb;
begin
  if action = 'logout' then
    delete from sessions where hash=q->>'hash';
    return jsonb_build_object('status',200);
  end if;
  -- Decisions are append-only. A stale CDN response must not undo a ban.
  insert into denied select key,value from jsonb_each_text(q->'denied')
    on conflict(id) do nothing;
  update accounts a set approved=true where not approved and roster ? a.id
    and lower(roster->>a.id)=lower(a.username);
  if action in ('register','upgrade','login') then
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
      if action='upgrade' and (roster->>member_id is distinct from q->>'username'
          or exists(select from denied where id=member_id)) then return '{"status":403}'; end if;
      if (select count(*) from accounts where created>now()-interval '1 minute')>=30 then
        return '{"status":429}';
      end if;
      insert into accounts(id,username,verifier,approved)
        values(member_id,q->>'username',q->>'verifier',action='upgrade')
        on conflict do nothing returning * into person;
      if not found then return '{"status":409}'; end if;
    end if;
    delete from sessions where expires<=now();
    insert into sessions values(q->>'hash',member_id,now()+interval '30 days');
    return jsonb_build_object('status',200,'data',jsonb_build_object('username',person.username));
  end if;

  select a.* into person from sessions s join accounts a using(id)
    where s.hash=q->>'hash' and s.expires>now() and a.id=member_id;
  if not found then return '{"status":401}'; end if;
  if exists(select from denied where id=member_id)
    or (person.approved and not (roster ? member_id))
    or (roster ? member_id and lower(roster->>member_id)<>lower(person.username))
    then return '{"status":403}'; end if;
  label := coalesce(roster->>member_id,person.username||' (pending)');
  if action='accounts' then
    select coalesce(jsonb_agg(name order by name),'[]') into results from (
      select value as name from jsonb_each_text(roster) where key not in (select id from denied)
      union select username||' (pending)' from accounts
        where not approved and not (roster ? id) and id not in (select id from denied)
    ) names;
  else
    if q ? 'body' then
      update accounts set last_post=now() where id=member_id
        and (last_post is null or last_post<=now()-interval '800 milliseconds');
      if not found then return '{"status":429}'; end if;
      insert into messages(room,username,body,sent)
        values(action,label,q->>'body',floor(extract(epoch from now())*1000));
    end if;
    select coalesce(jsonb_agg(m order by seq),'[]') into results from (
      select seq,username,body,sent from messages where room=action order by seq desc limit 100
    ) m;
  end if;
  return jsonb_build_object('status',200,'data',results);
end $$;
revoke all on function public.prestige_door_request(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_door_request(jsonb) to service_role;
