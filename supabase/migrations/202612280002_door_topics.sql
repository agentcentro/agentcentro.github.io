-- Keep the original conversation in general, including clients that omit a topic.
alter table prestige_account.door_messages
  add column topic text not null default 'general'
    check (topic in ('general','meeting-corridor'));
create index door_topic_recent on prestige_account.door_messages(topic, seq desc);

create or replace function public.prestige_door(q jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,prestige_account as $$
declare
  owner_id constant text := '3EPE-A88B-HUHY-2JP2';
  actor accounts%rowtype;
  target_id text := q->>'target';
  op text := q->>'op';
  roster jsonb := q->'roster';
  selected_topic text := case when q ? 'topic' then q->>'topic' else 'general' end;
  approved boolean;
  messages jsonb;
begin
  select a.* into actor from accounts a join sessions s on s.id=a.id
    where s.hash=q->>'hash' and s.expires>now() for update of a;
  if not found then return '{"status":401}'; end if;
  if jsonb_typeof(roster) is distinct from 'object' then return '{"status":503}'; end if;
  if roster->actor.id = 'null'::jsonb or exists(select from door_blocks where player=actor.id)
    then return '{"status":403}'; end if;

  if selected_topic is null or selected_topic not in ('general','meeting-corridor') then
    return '{"status":400}';
  end if;
  -- The Edge Function supplies the roster. A missing ID must fail closed.
  approved := coalesce(lower(roster->>actor.id)=lower(actor.username),false);
  if selected_topic='meeting-corridor' and not approved then
    return '{"status":403,"data":{"code":"approval_required"}}';
  end if;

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
    insert into door_messages(author,body,topic) values(actor.id,q->>'text',selected_topic);
  elsif op is distinct from 'read' then return '{"status":400}';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'seq',m.seq,'text',m.body,'sent',m.sent,'username',a.username,
    'id',case when actor.id=owner_id then a.id end,
    'status',case when lower(roster->>a.id)=lower(a.username) then 'Approved' else 'Waiting' end
  ) order by m.seq),'[]') into messages from (
    select * from door_messages d where d.topic=selected_topic
      and not exists(select from door_blocks where player=d.author)
      and (roster->d.author) is distinct from 'null'::jsonb
      order by seq desc limit 60
  ) m join accounts a on a.id=m.author;
  return jsonb_build_object('status',200,'data',jsonb_build_object(
    'topic',selected_topic,'username',actor.username,'moderator',actor.id=owner_id,
    'status',case when approved then 'Approved' else 'Waiting' end,
    'messages',messages));
end $$;
revoke all on function public.prestige_door(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_door(jsonb) to service_role;
