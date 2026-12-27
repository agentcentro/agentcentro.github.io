-- The retired /guest route stored regular PIN accounts. It always assigned
-- one of these exact prefixes followed by the account ID's first group.
-- Snapshot only those existing IDs. Later applicants can use any valid name.
-- Door checks this table for every read, send and moderation operation,
-- including requests made with an old token or a newly issued session.
insert into prestige_account.door_blocks(player, decision)
select a.id, 'reject'
from prestige_account.accounts a
where a.username = any (array[
  'Pixel_' || left(a.id,4), 'Moss_' || left(a.id,4),
  'Echo_' || left(a.id,4), 'Nova_' || left(a.id,4),
  'Ghost_' || left(a.id,4), 'Lucky_' || left(a.id,4),
  'Cloud_' || left(a.id,4), 'Orbit_' || left(a.id,4)
])
on conflict (player) do nothing;
