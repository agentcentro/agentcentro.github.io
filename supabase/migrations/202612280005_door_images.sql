-- No public bucket or permanent image URLs. Access follows the message.
create table prestige_account.door_images (
  message bigint primary key references prestige_account.door_messages(seq) on delete cascade,
  jpeg text not null check (length(jpeg)<=196631 and jpeg like 'data:image/jpeg;base64,%')
);
create table prestige_account.door_checks (
  day date not null, player text not null references prestige_account.accounts(id) on delete cascade,
  checks integer not null check (checks between 1 and 5), primary key(day,player)
);
revoke all on prestige_account.door_images, prestige_account.door_checks from public,anon,authenticated;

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
  profiles jsonb;
  own_profile uuid;
  retry_seconds integer;
  sent_at timestamptz;
  post_id bigint;
  today date;
  images jsonb;
  repeat_pause boolean := false;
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
  elsif op='profile' then
    -- The account row lock above serializes edits across this player's tabs.
    select ceil(extract(epoch from (edited + interval '10 seconds' - clock_timestamp())))
      into retry_seconds from door_profiles where player=actor.id;
    if retry_seconds>0 then
      return jsonb_build_object('status',429,'data',jsonb_build_object(
        'code','profile_cooldown','retryAfter',retry_seconds));
    end if;
    insert into door_profiles(player,display_name,bio,avatar)
      values(actor.id,q->>'displayName',q->>'bio',q->>'avatar')
      on conflict(player) do update set display_name=excluded.display_name,
        bio=excluded.bio,avatar=excluded.avatar,version=excluded.version,edited=excluded.edited;
  elsif op in ('send','reserve_image') then
    -- The account lock serializes all sends, including other tabs and rooms.
    sent_at := clock_timestamp();
    with recent as (
      select sent, lower(btrim(regexp_replace(body,'[[:space:]]+',' ','g'))) as normalized
      from door_messages where author=actor.id and sent>sent_at-interval '20 seconds'
    ), repeats as (
      select *, lag(sent,2) over (partition by normalized order by sent) as first_copy
      from recent
    )
    select ceil(extract(epoch from (
             max(sent) filter (where sent-first_copy<=interval '10 seconds')
             + interval '10 seconds' - sent_at))),
           count(*) filter (where sent>=sent_at-interval '10 seconds'
             and normalized=lower(btrim(regexp_replace(q->>'text','[[:space:]]+',' ','g'))))>=2
      into retry_seconds,repeat_pause from repeats;
    if retry_seconds>0 then
      return jsonb_build_object('status',429,'data',jsonb_build_object(
        'code','repeat_cooldown','retryAfter',retry_seconds));
    end if;
    if op='reserve_image' then
      -- One lock for the site-wide daily budget. A failed check still consumes a slot.
      perform pg_advisory_xact_lock(419336871);
      today := (clock_timestamp() at time zone 'UTC')::date;
      delete from door_checks where day<today;
      if (select coalesce(sum(checks),0) from door_checks where day=today)>=50
         or exists(select from door_checks where day=today and player=actor.id and checks>=5) then
        return '{"status":429,"data":{"code":"image_limit"}}';
      end if;
      insert into door_checks values(today,actor.id,1)
        on conflict(day,player) do update set checks=door_checks.checks+1;
      return '{"status":200}';
    end if;
    insert into door_messages(author,body,topic,sent) values(actor.id,q->>'text',selected_topic,sent_at)
      returning seq into post_id;
    if q ? 'image' then
      insert into door_images(message,jpeg) values(post_id,q->>'image');
    end if;
  elsif op is distinct from 'read' then return '{"status":400}';
  end if;

  -- Use one snapshot for messages, profile references, and their cached payloads.
  -- A supplied cache ID can only suppress data. It never selects another player.
  with recent as (
    select * from door_messages d where d.topic=selected_topic
      and not exists(select from door_blocks where player=d.author)
      and (roster->d.author) is distinct from 'null'::jsonb
      order by seq desc limit 60
  )
  select
    (select version from door_profiles where player=actor.id),
    (select coalesce(jsonb_agg(jsonb_build_object(
      'hasImage',exists(select from door_images where message=m.seq),
      'seq',m.seq,'text',m.body,'sent',m.sent,'username',a.username,
      'id',case when actor.id=owner_id then a.id end,
      'status',case when lower(roster->>a.id)=lower(a.username) then 'Approved' else 'Waiting' end,
      'speaker',a.speaker,'profileId',p.version
    ) order by m.seq),'[]')
    from recent m join accounts a on a.id=m.author
      left join door_profiles p on p.player=m.author),
    (select coalesce(jsonb_object_agg(p.version::text,jsonb_build_object(
      'displayName',p.display_name,'bio',p.bio,'avatar',p.avatar
    )),'{}')
    from door_profiles p
    where p.player in (select author from recent union select actor.id)
      and not (coalesce(q->'knownProfiles','[]'::jsonb) ? p.version::text))
    ,(select coalesce(jsonb_object_agg(i.message::text,i.jpeg),'{}')
      from door_images i join recent r on r.seq=i.message
      where not (coalesce(q->'knownImages','[]'::jsonb) ? i.message::text))
  into own_profile,messages,profiles,images;

  return jsonb_build_object('status',200,'data',jsonb_build_object(
    'retryAfter',case when repeat_pause then 10 else 0 end,
    'topic',selected_topic,'username',actor.username,'moderator',actor.id=owner_id,
    'status',case when approved then 'Approved' else 'Waiting' end,
    'speaker',actor.speaker,'profileId',own_profile,'profiles',profiles,'images',images,'messages',messages));
end $$;
revoke all on function public.prestige_door(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_door(jsonb) to service_role;
