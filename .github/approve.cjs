const fs = require('node:fs');

function approve(roster, input, decisions = '') {
  const match = /^((?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}) *\| *([a-zA-Z0-9_]{1,30})$/.exec(input.trim());
  if (!match) throw new Error('Paste only the ID | Username line from the application.');
  const [, id, name] = match;
  if (decisions.split(/\r?\n/).some(line => line.split(' | ')[0] === id)) {
    throw new Error('This application was rejected or banned.');
  }
  for (const line of roster.trim().split(/\r?\n/)) {
    const [existingId, existingName] = line.split(' | ');
    if (existingId === id || existingName?.toLowerCase() === name.toLowerCase()) {
      throw new Error('This clan ID or Roblox username is already listed.');
    }
  }
  return [roster.trim(), id + ' | ' + name].filter(Boolean).join('\n') + '\n';
}

if (require.main === module) {
  const roster = fs.readFileSync('members.txt', 'utf8');
  const decisions = fs.readFileSync('decisions.txt', 'utf8');
  fs.writeFileSync('members.txt', approve(roster, process.env.APPLICATION, decisions));
}
module.exports = approve;
