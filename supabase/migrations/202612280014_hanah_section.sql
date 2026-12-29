-- Removing the Guest override does not grant meeting or moderator access.
update prestige_account.accounts set is_guest=false
where id='ZV5V-WFSC-V2MD-9T4N' and special_role='hanah' and is_guest;

create or replace function public.prestige_door(q jsonb)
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
  select jsonb_object_agg(a.speaker,jsonb_build_object('label',r.label,'icon',r.icon) ||
    case when a.id='ZV5V-WFSC-V2MD-9T4N' and r.name='hanah' and not a.is_guest
      then '{"section":"hanah"}'::jsonb else '{}'::jsonb end)
    into tags from visible join accounts a using(speaker) join special_roles r on r.name=a.special_role;
  if tags is null then return result; end if;
  return jsonb_set(result,'{data,specialRoles}',tags);
end $$;
