const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('encrypted receipt, duplicate lock, offline state and roster approval', async () => {
  const storage = new Map();
  let roster = '';
  const context = vm.createContext({
    crypto,TextEncoder,TextDecoder,AbortSignal,navigator:{},location:{hostname:'localhost'},
    localStorage:{
      getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)
    },
    fetch:async()=>new Response(roster,{status:roster === null ? 503 : 200})
  });
  const load = () => vm.runInContext(fs.readFileSync('accounts.js','utf8'),context);
  load();
  const data = {username:'Member1',password:'demo passphrase',description:'Private text',experience:'Average',profile:'test'};
  const results = await Promise.all([context.registerReceipt(data),context.registerReceipt(data)]);
  assert.equal(results.filter(r=>r.created).length,1);
  const id = results[0].id;
  assert.equal(results[1].id,id);
  const stored = JSON.stringify([...storage]);
  for (const value of [data.username,data.password,data.description]) assert(!stored.includes(value));
  assert.equal((await context.pendingReceipt()).pending,true);
  await assert.rejects(context.unlockReceipt(id,'wrong'));
  const unlocked = await context.unlockReceipt(id,data.password);
  assert.equal(unlocked.description,data.description);
  const message = context.applicationMessage(unlocked);
  assert(!message.includes(data.password));
  roster = null;
  assert((await context.pendingReceipt()).offline);
  roster = require('./approve.cjs')('',message.split('\n')[3]);
  assert.equal(await context.isApproved(id,data.username),true);
  assert.equal((await context.pendingReceipt()).pending,false);
  assert.equal((await context.unlockReceipt(id,data.password)).username,data.username);
  assert((await context.registerReceipt(data)).created);
});
