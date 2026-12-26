const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {openDoor} = require('../door-server.cjs');

test('Door serves clean URLs and shares only authorized channel history',async t => {
  const members = new Map([['first','Alice'],['second','Bob']]);
  const {server,issue} = openDoor(':memory:',()=>members);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const route of ['/door','/door.html','/account?next=door','/door.js','/door.css','/unauthID']) {
    assert.equal((await fetch(base+route)).status,200);
  }
  assert.equal((await fetch(base+'/door-server.cjs')).status,404);
  const first = issue('first'), second = issue('second');
  const request = (id,key,body,room='general') => fetch(base+'/api/door/'+room,{
    method:body === undefined ? 'GET':'POST',body,
    headers:{Authorization:'Bearer '+key,'X-Prestige-ID':id}
  });
  assert.throws(()=>issue('unknown'));
  assert.equal((await request('first','first')).status,403);
  assert.equal((await request('second',first,'fake')).status,403);
  assert.equal((await request('first',first,'  ')).status,400);
  assert.equal((await request('first',first,'x'.repeat(1001))).status,400);
  const message = '<b>plain text</b>';
  assert.equal((await request('first',first,message)).status,200);
  assert.equal((await request('first',first,'spam')).status,429);
  const rows = await (await request('second',second)).json();
  assert.equal(rows[0].username,'Alice');
  assert.equal(rows[0].body,message);
  assert.equal(rows[0].id,undefined);
  assert.deepEqual(await (await request('second',second,undefined,'matches')).json(),[]);
  assert.equal((await request('second',second,'hi')).status,200);
  assert.equal((await (await request('first',first)).json())[1].username,'Bob');
  issue('first');
  assert.equal((await request('first',first)).status,403);
  members.delete('second');
  assert.equal((await request('second',second)).status,403);
});
