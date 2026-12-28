const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');

const tick = () => new Promise(resolve=>setImmediate(resolve));
const gif = (letter,width=120,height=95) => ({checksum:letter.repeat(32),width,height});

function setup(t) {
  const {window:w} = new JSDOM('<div id="gif-picker" hidden></div><button id="gif-toggle" type="button">GIF</button>',{
    url:'https://prestigeclan.com/door',runScripts:'outside-only'
  });
  t.after(()=>w.close());
  const find = selector=>w.document.querySelector(selector);
  const toggle = find('#gif-toggle');
  const panel = find('#gif-picker');
  const selected = [];
  const requests = [];
  let openings = 0;
  w.fetch = (url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
  w.eval(fs.readFileSync('door-gifs.js','utf8'));
  const api = w.createDoorGifs(url=>selected.push(url),()=>openings++);
  toggle.click();
  const input = find('input');
  function submit(value) {
    input.value = value;
    find('form').requestSubmit();
  }
  function key(key) {
    w.document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key,bubbles:true}));
  }
  assert.equal(openings,1);
  assert.equal(w.document.activeElement,input);
  assert.equal(requests.length,0);
  return {w,find,toggle,panel,input,selected,requests,api,submit,key};
}

test('GIF choice returns only an archive image and never sends a message',async t=>{
  const {w,find,toggle,panel,selected,requests,submit,key} = setup(t);
  submit('cat & dog');
  assert.equal(requests.length,1);
  const {url,options,resolve} = requests[0];
  assert.equal(url,'https://gifcities.archive.org/api/v1/gifsearch?q=cat+%26+dog&limit=100');
  assert.equal(options.credentials,'omit');
  assert.equal(options.referrerPolicy,'no-referrer');
  resolve(Response.json([gif('A',20,20),gif('B'),gif('B'),gif('C',1,1),
    {...gif('D'),checksum:'https://example.com/track.gif'}]));
  await tick();
  assert.equal(panel.querySelectorAll('img').length,2);
  assert.equal(find('img').src,'https://blob.gifcities.org/gifcities/'+'B'.repeat(32)+'.gif');
  assert.equal(find('img').referrerPolicy,'no-referrer');
  assert.deepEqual(selected,[]);
  key('ArrowDown');
  assert.equal(w.document.activeElement,find('.gif-results button'));
  w.document.activeElement.click();
  assert.deepEqual(selected,['https://blob.gifcities.org/gifcities/'+'B'.repeat(32)+'.gif']);
  assert.equal(panel.hidden,true);
  assert.equal(toggle.getAttribute('aria-expanded'),'false');
  assert.equal(find('input').value,'');
});

test('Late GIF searches are ignored across newer queries and topic changes',async t=>{
  const {find,panel,api,requests,submit} = setup(t);
  find('.gif-chips button').click();
  submit('wave');
  assert.equal(requests[0].options.signal.aborted,true);
  requests[1].resolve(Response.json([gif('B')]));
  await tick();
  requests[0].resolve(Response.json([gif('A')]));
  await tick();
  assert.ok(find('img').src.endsWith('B'.repeat(32)+'.gif'));
  submit('laugh');
  api.close();
  assert.equal(requests[2].options.signal.aborted,true);
  requests[2].resolve(Response.json([gif('C')]));
  await tick();
  assert.equal(panel.hidden,true);
  assert.equal(find('img'),null);
});

test('GIF picker handles unavailable images, empty results, HTTP errors and Escape',async t=>{
  const {w,find,panel,toggle,requests,submit,key} = setup(t);
  const status = find('[role="status"]');
  submit('wave');
  requests[0].resolve(Response.json([gif('C')]));
  await tick();
  find('img').dispatchEvent(new w.Event('error'));
  assert.match(status.textContent,/unavailable/i);
  submit('absent');
  requests[1].resolve(Response.json([]));
  await tick();
  assert.match(status.textContent,/No matches/i);
  submit('retry');
  requests[2].resolve(new Response(null,{status:503}));
  await tick();
  assert.match(status.textContent,/retry/i);
  key('Escape');
  assert.equal(panel.hidden,true);
  assert.equal(w.document.activeElement,toggle);
});
