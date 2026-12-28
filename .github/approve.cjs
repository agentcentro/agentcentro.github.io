const fs = require('node:fs');
const clanDecisions = 'https://kmfhsebmoxbrcppxhiuk.supabase.co/functions/v1/accounts/decisions';

function approve(roster, input, decisions = '') {
  const match = /^((?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}) *\| *([a-zA-Z0-9_]{1,30})$/.exec(input.trim());
  if (!match) throw new Error('Paste only the ID | Username line from the application.');
  const [, id, name] = match;
  const denied = new Set(decisions.split(/\r?\n/).map(line => line.split(' | ')[0]));
  if (denied.has(id)) {
    throw new Error('This application was rejected or banned.');
  }
  // Sync removals before checking duplicates so a removed player can reapply.
  const members = roster.trim().split(/\r?\n/).filter(line => line && !denied.has(line.split(' | ')[0]));
  for (const line of members) {
    const [existingId, existingName] = line.split(' | ');
    if (existingId === id || existingName?.toLowerCase() === name.toLowerCase()) {
      throw new Error('This clan ID or Roblox username is already listed.');
    }
  }
  return [...members, id + ' | ' + name].join('\n') + '\n';
}

async function approveWithClan(roster, input, decisions, request = fetch) {
  const response = await request(clanDecisions, {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Could not check clan removals. Retry the workflow.');
  const data = await response.json();
  if (!Array.isArray(data?.decisions) || !data.decisions.every(entry =>
    typeof entry?.id === 'string' && /^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}$/.test(entry.id) &&
    ['Rejected','BANNED!'].includes(entry.state))) {
    throw new Error('Invalid clan decisions. Approval stopped.');
  }
  const live = data.decisions.map(({id,state}) => id + ' | ' + state);
  return approve(roster, input, [decisions, ...live].join('\n'));
}

if (require.main === module) {
  const roster = fs.readFileSync('members.txt', 'utf8');
  const decisions = fs.readFileSync('decisions.txt', 'utf8');
  approveWithClan(roster, process.env.APPLICATION, decisions)
    .then(members => fs.writeFileSync('members.txt', members))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
module.exports = approve;
module.exports.withClan = approveWithClan;
