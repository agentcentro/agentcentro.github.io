-- Cosmetic badges are separate from membership and moderation.
create table prestige_account.special_roles (
  name text primary key check (name ~ '^[a-z][a-z0-9_-]{0,23}$'),
  label text not null check (length(trim(label)) between 1 and 20),
  icon text not null check (icon in ('heart','star','crown','diamond'))
);
revoke all on prestige_account.special_roles from public,anon,authenticated,service_role;
alter table prestige_account.accounts add column special_role text
  references prestige_account.special_roles(name) on delete set null;
insert into prestige_account.special_roles values ('hanah','Mother','heart');
update prestige_account.accounts set special_role='hanah' where id='ZV5V-WFSC-V2MD-9T4N';

-- Keep the existing session, owner and roster checks in one place.
alter function public.prestige_clan(jsonb) set schema prestige_account;
revoke all on function prestige_account.prestige_clan(jsonb) from public,anon,authenticated,service_role;
create function public.prestige_clan(q jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,prestige_account as $$
declare
  editing boolean := q->>'op'='role';
  result jsonb;
  tag jsonb := q->'role';
  target_id text := q->>'target';
  members jsonb;
  roles jsonb;
begin
  result := prestige_account.prestige_clan(case when editing then q || '{"op":"list"}' else q end);
  if result->>'status'<>'200' or result#>'{data,members}' is null then return result; end if;
  if editing then
    if not exists(select from jsonb_array_elements(result#>'{data,members}') m where m->>'id'=target_id)
      then return '{"status":404}'; end if;
    if tag is distinct from 'null'::jsonb then
      if jsonb_typeof(tag) is distinct from 'object' or tag->>'name' is null then return '{"status":400}'; end if;
      if tag ? 'label' then
        insert into special_roles(name,label,icon) values(tag->>'name',tag->>'label',tag->>'icon')
          on conflict do nothing;
        if not found then return '{"status":409}'; end if;
      elsif not exists(select from special_roles where name=tag->>'name') then return '{"status":404}';
      end if;
    end if;
    update accounts set special_role=tag->>'name' where id=target_id;
  end if;
  select coalesce(jsonb_agg(case when a.special_role is null then m
    else m || jsonb_build_object('specialRole',a.special_role) end order by pos),'[]')
    into members from jsonb_array_elements(result#>'{data,members}') with ordinality as items(m,pos)
    join accounts a on a.id=m->>'id';
  select coalesce(jsonb_agg(to_jsonb(r) order by name),'[]') into roles from special_roles r;
  return jsonb_build_object('status',200,'data',jsonb_build_object('members',members,'roles',roles));
end $$;
revoke all on function public.prestige_clan(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_clan(jsonb) to service_role;

-- Publish only visible speakers' badges, never account IDs or the role directory.
alter function public.prestige_door(jsonb) set schema prestige_account;
revoke all on function prestige_account.prestige_door(jsonb) from public,anon,authenticated,service_role;
create function public.prestige_door(q jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,prestige_account as $$
declare
  result jsonb := prestige_account.prestige_door(q);
  tags jsonb;
begin
  if result#>>'{data,speaker}' is null then return result; end if;
  with visible as (
    select (result#>>'{data,speaker}')::uuid as speaker
    union select (m->>'speaker')::uuid from jsonb_array_elements(result#>'{data,messages}') m
  )
  select jsonb_object_agg(a.speaker,jsonb_build_object('label',r.label,'icon',r.icon))
    into tags from visible join accounts a using(speaker) join special_roles r on r.name=a.special_role;
  if tags is null then return result; end if;
  return jsonb_set(result,'{data,specialRoles}',tags);
end $$;
revoke all on function public.prestige_door(jsonb) from public,anon,authenticated;
grant execute on function public.prestige_door(jsonb) to service_role;
