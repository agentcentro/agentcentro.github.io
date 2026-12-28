const test = require('node:test');
const assert = require('node:assert/strict');
const {withClan} = require('./approve.cjs');

const removed = 'AAAA-AAAA-AAAA-1111';
const banned = 'BBBB-BBBB-BBBB-2222';
const rejected = 'CCCC-CCCC-CCCC-3333';
const member = 'DDDD-DDDD-DDDD-4444 | Existing';
const newId = 'EEEE-EEEE-EEEE-5555';
const roster = [removed + ' | Player', member, banned + ' | Other'].join('\r\n');
const decisions = '# Application ID | Decision\n' + rejected + ' | Rejected\n';
const request = async (url, options) => {
  assert.match(url, /\/functions\/v1\/accounts\/decisions$/);
  assert.equal(options.method, 'POST');
  return Response.json({decisions: [{id:removed,state:'Rejected'},{id:banned,state:'BANNED!'}]});
};

test('approval syncs clan removals and accepts a fresh application after removal', async () => {
  const application = newId + ' | PLAYER';
  assert.equal(await withClan(roster, application, decisions, request), member + '\n' + application + '\n');
  await assert.rejects(withClan(roster, newId + ' | existing', decisions, request), /already listed/);
});

test('neither a live nor a saved decision can be bypassed by approving a different username', async () => {
  for (const id of [removed, banned, rejected]) {
    await assert.rejects(withClan(roster, id + ' | SomeoneElse', decisions, request), /rejected or banned/);
  }
});

test('unavailable or malformed clan decisions stop approval', async () => {
  for (const unavailable of [
    async () => { throw Error('Offline'); },
    async () => Response.json({decisions:[]}, {status:503}),
    async () => Response.json({}),
    async () => Response.json({decisions:[{id:removed,state:'Unknown'}]}),
    async () => Response.json({decisions:[{id:'',state:'BANNED!'}]})
  ]) {
    await assert.rejects(withClan(roster, newId + ' | NewPlayer', decisions, unavailable));
  }
});
