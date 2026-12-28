const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');

const tick = () => new Promise(resolve=>setImmediate(resolve));
const gif = letter => {
  const id = letter.repeat(9);
  const url = 'https://media2.giphy.com/media/'+id+'/';
  return {id,images:{fixed_width:{url:url+'200w.gif?x=1'},original:{url:url+'giphy.gif?x=2'}}};
};
const reply = data=>Response.json({data});

function setup(t) {
  const {window:w} = new JSDOM('<meta name="giphy-key" content="test-key"><div id="gif-picker" hidden></div><button id="gif-toggle" type="button">GIF</button>',{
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
  const api = w.createDoorGifs((...args)=>selected.push(args),()=>openings++);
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

test('GIF choice returns a GIPHY share link and full preview and never sends a message',async t=>{
  const {w,find,toggle,panel,selected,requests,submit,key} = setup(t);
  submit('cat & dog');
  assert.equal(requests.length,1);
  const {url,options,resolve} = requests[0];
  assert.equal(url,'https://api.giphy.com/v1/gifs/search?api_key=test-key&q=cat+%26+dog&limit=18&rating=g');
  assert.equal(options.credentials,'omit');
  assert.equal(options.referrerPolicy,'no-referrer');
  resolve(reply([gif('B'),gif('A'),
    {...gif('D'),images:{fixed_width:{url:'https://example.com/track.gif'}}}]));
  await tick();
  assert.equal(panel.querySelectorAll('.gif-results img').length,2);
  assert.equal(find('.gif-results img').src,gif('B').images.fixed_width.url);
  assert.equal(find('.gif-results img').referrerPolicy,'no-referrer');
  assert.deepEqual(selected,[]);
  key('ArrowDown');
  assert.equal(w.document.activeElement,find('.gif-results button'));
  w.document.activeElement.click();
  assert.deepEqual(selected,[['https://giphy.com/gifs/BBBBBBBBB',gif('B').images.original.url]]);
  assert.equal(panel.hidden,true);
  assert.equal(toggle.getAttribute('aria-expanded'),'false');
  assert.equal(find('input').value,'');
});

test('Late GIF searches are ignored across newer queries and topic changes',async t=>{
  const {find,panel,api,requests,submit} = setup(t);
  find('.gif-chips button').click();
  submit('wave');
  assert.equal(requests[0].options.signal.aborted,true);
  requests[1].resolve(reply([gif('B')]));
  await tick();
  requests[0].resolve(reply([gif('A')]));
  await tick();
  assert.equal(find('.gif-results img').src,gif('B').images.fixed_width.url);
  assert.equal(requests[1].url,'https://api.giphy.com/v1/gifs/search?api_key=test-key&q=wave&limit=18&rating=g');
  submit('laugh');
  api.close();
  assert.equal(requests[2].options.signal.aborted,true);
  requests[2].resolve(reply([gif('C')]));
  await tick();
  assert.equal(panel.hidden,true);
  assert.equal(find('.gif-results img'),null);
});

test('GIF picker handles unavailable images, empty results, HTTP errors and Escape',async t=>{
  const {w,find,panel,toggle,requests,submit,key} = setup(t);
  const status = find('[role="status"]');
  submit('wave');
  requests[0].resolve(reply([gif('C')]));
  await tick();
  find('.gif-results img').dispatchEvent(new w.Event('error'));
  assert.match(status.textContent,/unavailable/i);
  submit('absent');
  requests[1].resolve(reply([]));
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

test('GIPHY rate limit leaves a working external search link',async t=>{
  const {find,requests,submit} = setup(t);
  submit('big cat');
  requests[0].resolve(new Response(null,{status:429}));
  await tick();
  assert.match(find('[role="status"]').textContent,/limit/);
  assert.equal(find('.giphy').href,'https://giphy.com/search/big-cat');
});
