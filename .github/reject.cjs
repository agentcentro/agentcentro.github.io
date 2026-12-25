const fs = require('node:fs');

function reject(roster, decisions, input, action) {
  const match = /^((?:[A-Z0-9]{4}-){3}[A-Z0-9]{4})(?: *\| *[a-zA-Z0-9_]{1,30})?$/.exec(input.trim());
  if (!match) throw new Error('Paste the application ID or the ID | Username line.');
  if (!['reject','ban'].includes(action)) throw new Error('Unknown decision.');
  const id = match[1];
  if (roster.split(/\r?\n/).some(line => line.split(' | ')[0] === id)) {
    throw new Error('This application is already approved.');
  }
  if (decisions.split(/\r?\n/).some(line => line.split(' | ')[0] === id)) {
    throw new Error('This application has already been reviewed.');
  }
  const status = action === 'ban' ? 'BANNED!' : 'Rejected';
  return decisions.trimEnd() + '\n' + id + ' | ' + status + '\n';
}

if (require.main === module) {
  const roster = fs.readFileSync('members.txt','utf8');
  const decisions = fs.readFileSync('decisions.txt','utf8');
  fs.writeFileSync('decisions.txt',reject(roster,decisions,process.env.APPLICATION,process.argv[2]));
}
module.exports = reject;
