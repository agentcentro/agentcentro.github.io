-- A session may signal only its own activity. Logging out removes its signal.
alter table prestige_account.sessions add column active_until timestamptz;
create index door_presence_lookup on prestige_account.sessions(id,active_until)
  where active_until is not null;

create function public.prestige_presence(q jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,prestige_account as $$
begin
  update sessions s set active_until=least(s.expires,now()+interval '45 seconds')
    where s.hash=q->>'hash' and s.expires>now()
      and not exists(select from door_blocks b where b.player=s.id);
  if not found then return '{"status":401}'; end if;
  return '{"status":200}';
end $$;
revoke all on function public.prestige_presence(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_presence(jsonb) to service_role;

create or replace function public.prestige_door(q jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,prestige_account as $$
declare
  owner_id constant text := '3EPE-A88B-HUHY-2JP2';
  co_owner_id constant text := 'K22A-5T26-P5VJ-D9EE';
  actor accounts%rowtype;
  target_id text := q->>'target';
  op text := q->>'op';
  roster jsonb := q->'roster';
  selected_topic text := case when q ? 'topic' then q->>'topic' else 'general' end;
  approved boolean;
  messages jsonb;
  online_speakers jsonb;
  profiles jsonb;
  own_profile uuid;
  retry_seconds integer;
  sent_at timestamptz;
  post_id bigint;
  post_author text;
  muted boolean;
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

  muted := exists(select from door_mutes where player=actor.id);
  if op in ('delete','delete_image','react') then
    -- Lock the post before checking authorship, limiting reactions or deleting.
    select seq,author into post_id,post_author from door_messages
      where topic=selected_topic and seq=(q->>'seq')::bigint
        and not exists(select from door_blocks where player=author)
        and (roster->author) is distinct from 'null'::jsonb for update;
    if not found then return '{"status":404}'; end if;
    if op='react' then
      if (q->>'active')::boolean then
        if muted then return '{"status":409,"data":{"code":"muted"}}'; end if;
        if not exists(select from door_reactions where message=post_id and emoji=q->>'emoji')
          and (select count(distinct emoji) from door_reactions where message=post_id)>=20 then
          return '{"status":409,"data":{"code":"reaction_limit"}}';
        end if;
        insert into door_reactions(message,player,emoji) values(post_id,actor.id,q->>'emoji')
          on conflict do nothing;
      else
        delete from door_reactions where message=post_id and player=actor.id and emoji=q->>'emoji';
      end if;
    elsif actor.id<>owner_id and actor.id<>post_author then
      return '{"status":403,"data":{"code":"not_author"}}';
    elsif op='delete_image' then
      delete from door_images where message=post_id;
      if not found then return '{"status":404}'; end if;
      delete from door_messages where seq=post_id and body='[Image]';
    else
      -- Attached images cascade with their message.
      delete from door_messages where seq=post_id;
    end if;
  elsif op in ('mute','unmute') then
    if actor.id<>owner_id or target_id=owner_id then return '{"status":403}'; end if;
    perform 1 from accounts where id=target_id for update;
    if not found then return '{"status":404}'; end if;
    if op='mute' then
      insert into door_mutes(player) values(target_id) on conflict do nothing;
    else
      delete from door_mutes where player=target_id;
    end if;
  elsif op in ('ban','reject') then
    if actor.id<>owner_id or target_id=owner_id then return '{"status":403}'; end if;
    perform 1 from accounts where id=target_id for update;
    if not found then return '{"status":404}'; end if;
    delete from door_mutes where player=target_id;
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
  elsif op='send' then
    if muted then return '{"status":409,"data":{"code":"muted"}}'; end if;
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
      'isOwner',a.id=owner_id,'isCoOwner',a.id=co_owner_id,
      'mine',m.author=actor.id,
      'reactions',(select coalesce(jsonb_agg(jsonb_build_object(
        'emoji',r.emoji,'count',r.total,'mine',r.mine) order by r.first_at,r.emoji),'[]')
        from (select emoji,count(*) as total,bool_or(player=actor.id) as mine,min(created) as first_at
          from door_reactions dr where dr.message=m.seq
            and not exists(select from door_blocks b where b.player=dr.player)
            and (roster->dr.player) is distinct from 'null'::jsonb
          group by emoji) r),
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
    -- Expose only speaker keys already visible in this room. Never expose last-seen times.
    ,(select coalesce(jsonb_agg(u.speaker),'[]') from accounts u
      where u.id in (select author from recent union select actor.id)
        and exists(select from sessions s where s.id=u.id and s.active_until>now() and s.expires>now()))
  into own_profile,messages,profiles,images,online_speakers;

  return jsonb_build_object('status',200,'data',jsonb_build_object(
    'isOwner',actor.id=owner_id,'isCoOwner',actor.id=co_owner_id,'muted',muted,
    'mutedPlayers',case when actor.id=owner_id then
      (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'username',a.username)
        order by dm.muted_at desc),'[]') from door_mutes dm join accounts a on a.id=dm.player)
      else '[]'::jsonb end,
    'online',online_speakers,
    'retryAfter',case when repeat_pause then 10 else 0 end,
    'topic',selected_topic,'username',actor.username,'moderator',actor.id=owner_id,
    'status',case when approved then 'Approved' else 'Waiting' end,
    'speaker',actor.speaker,'profileId',own_profile,'profiles',profiles,'images',images,'messages',messages));
end $$;
revoke all on function public.prestige_door(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_door(jsonb) to service_role;
