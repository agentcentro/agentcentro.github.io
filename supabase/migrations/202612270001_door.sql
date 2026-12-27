create table prestige_account.door_messages (
  seq bigint generated always as identity primary key,
  author text not null references prestige_account.accounts(id),
  body text not null check (length(trim(body)) between 1 and 500),
  sent timestamptz not null default now()
);
create index door_last_post on prestige_account.door_messages(author,sent desc);
create table prestige_account.door_blocks (
  player text primary key references prestige_account.accounts(id),
  decision text not null check (decision in ('ban','reject')),
  decided timestamptz not null default now()
);

create function public.prestige_door(q jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,prestige_account as $$
declare
  owner_id constant text := '3EPE-A88B-HUHY-2JP2';
  actor accounts%rowtype;
  target_id text := q->>'target';
  op text := q->>'op';
  roster jsonb := q->'roster';
  messages jsonb;
begin
  select a.* into actor from accounts a join sessions s on s.id=a.id
    where s.hash=q->>'hash' and s.expires>now() for update of a;
  if not found then return '{"status":401}'; end if;
  if jsonb_typeof(roster) is distinct from 'object' then return '{"status":503}'; end if;
  if roster->actor.id = 'null'::jsonb or exists(select from door_blocks where player=actor.id)
    then return '{"status":403}'; end if;

  if op in ('ban','reject') then
    if actor.id<>owner_id or target_id=owner_id then return '{"status":403}'; end if;
    perform 1 from accounts where id=target_id for update;
    if not found then return '{"status":404}'; end if;
    insert into door_blocks(player,decision) values(target_id,op)
      on conflict(player) do update set decision=excluded.decision,decided=now()
      where door_blocks.decision='reject';
  elsif op='send' then
    if exists(select from door_messages where author=actor.id and sent>now()-interval '2 seconds')
      then return '{"status":429}'; end if;
    insert into door_messages(author,body) values(actor.id,q->>'text');
  elsif op is distinct from 'read' then return '{"status":400}';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'seq',m.seq,'text',m.body,'sent',m.sent,'username',a.username,
    'id',case when actor.id=owner_id then a.id end,
    'status',case when lower(roster->>a.id)=lower(a.username) then 'Approved' else 'Waiting' end
  ) order by m.seq),'[]') into messages from (
    select * from door_messages d where not exists(select from door_blocks where player=d.author)
      and (roster->d.author) is distinct from 'null'::jsonb
      order by seq desc limit 60
  ) m join accounts a on a.id=m.author;
  return jsonb_build_object('status',200,'data',jsonb_build_object(
    'username',actor.username,'moderator',actor.id=owner_id,
    'status',case when lower(roster->>actor.id)=lower(actor.username) then 'Approved' else 'Waiting' end,
    'messages',messages));
end $$;
revoke all on function public.prestige_door(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_door(jsonb) to service_role;
