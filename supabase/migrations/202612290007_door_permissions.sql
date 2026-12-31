begin;
set local lock_timeout='5s';

-- Check the same locked account and roster used to label each post.
-- Patch only these conditions, preserving the existing upload and moderation code.
do $migration$
declare
  original text := pg_get_functiondef('prestige_account.prestige_door(jsonb)'::regprocedure);
  updated text;
begin
  updated := replace(original,
    $old$if selected_topic='meeting-corridor' and not approved then$old$,
    $new$if selected_topic='meeting-corridor' and (not approved or actor.special_role='hanah') then$new$);
  if updated=original then raise exception 'Unexpected meeting access check'; end if;
  original := updated;
  updated := replace(original,$old$elsif op='send' then$old$,
    $new$elsif op='send' then
    if not approved and not actor.is_guest and (
      q ? 'image' or translate(lower(normalize(q->>'text',NFKC)),
        U&'\3002\200B\200C\200D\2060\FEFF','.') ~
        '(https?://|ftp://|www\.|[[:alnum:]_-]+\.[a-z]{2,}\M|([0-9]{1,3}\.){3}[0-9]{1,3}\M)'
    ) then return '{"status":403,"data":{"code":"waiting_text_only"}}'; end if;$new$);
  if updated=original then raise exception 'Unexpected send handler'; end if;
  execute updated;

  -- Preserve General roles and media privileges. Exclude this role from the
  -- private participant list and expose the restriction even on other accounts.
  original := pg_get_functiondef('prestige_account.door_with_participants(jsonb)'::regprocedure);
  updated := replace(original,$old$or r.status='Approved'$old$,
    $new$or (r.status='Approved' and a.special_role is distinct from 'hanah')$new$);
  if updated=original then raise exception 'Unexpected participant filter'; end if;
  original := updated;
  updated := replace(original,$old$v.player=hanah_id and r.name='hanah'$old$,$new$r.name='hanah'$new$);
  if updated=original then raise exception 'Unexpected role filter'; end if;
  execute updated;

  original := pg_get_functiondef('prestige_account.prestige_voice(jsonb)'::regprocedure);
  if regexp_count(original,'r.status=''Approved''')<>2 then raise exception 'Unexpected voice checks'; end if;
  execute replace(original,$old$r.status='Approved'$old$,
    $new$r.status='Approved' and not exists(select from accounts a where a.id=r.player and a.special_role='hanah')$new$);
end $migration$;

delete from prestige_account.voice_calls c using prestige_account.accounts a
where a.id=c.player and a.special_role='hanah';
commit;
