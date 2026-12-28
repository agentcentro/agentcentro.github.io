const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');

function render(t,text) {
  const {window:w} = new JSDOM('<div class="post"><div>Player</div></div>',{runScripts:'outside-only'});
  t.after(()=>w.close());
  w.eval(fs.readFileSync('door-links.js','utf8'));
  const post = w.document.querySelector('.post');
  w.renderDoorLinks(post,text);
  assert.equal(post.firstChild.textContent,'Player');
  assert.equal(post.querySelector('p').textContent,text);
  for (const anchor of post.querySelectorAll('a')) {
    assert.equal(anchor.target,'_blank');
    assert.equal(anchor.rel,'noopener noreferrer');
    assert.equal(anchor.referrerPolicy,'no-referrer');
  }
  return post;
}

test('Door preserves text, query strings and balanced punctuation while linking URLs',t=>{
  const url = 'https://example.org/wiki/Title_(film)?lang=en&year=2026';
  const post = render(t,'Try ('+url+'), www.example.org/an%20article! Then\nhttp://example.net.');
  assert.deepEqual([...post.querySelectorAll('p a')].map(a=>a.href),[
    url,'https://www.example.org/an%20article','http://example.net/'
  ]);
  assert.deepEqual([...post.querySelectorAll('.door-card strong')].map(n=>n.textContent),[
    'wiki / Title_(film)','an article','Open website'
  ]);
  assert.equal(post.querySelector('img'),null);
});

test('Door limits previews to three unique links and keeps every text link clickable',t=>{
  const post = render(t,'https://one.test https://one.test/ https://two.test https://three.test https://four.test');
  assert.equal(post.querySelectorAll('p a').length,5);
  assert.equal(post.querySelectorAll('.door-card').length,3);
});

test('Only real YouTube destinations get video thumbnails and remain clickable if media fails',t=>{
  const id = 'zbTmx76OJms';
  const short = 'https://youtube.com/shorts/'+id+'?si=share';
  const post = render(t,short+' https://www.youtube.com/watch?v='+id+' https://youtu.be/'+id);
  const cards = post.querySelectorAll('.door-video');
  assert.equal(cards.length,3);
  assert.equal(cards[0].href,short);
  assert.match(cards[0].textContent,/Shorts/);
  for (const card of cards) {
    const img = card.querySelector('img');
    assert.equal(img.src,'https://i.ytimg.com/vi/'+id+'/hqdefault.jpg');
    assert.equal(img.referrerPolicy,'no-referrer');
    img.onerror();
    assert.equal(card.querySelector('img'),null);
    assert.match(card.textContent,/YouTube/);
  }
  const unsafe = render(t,'https://youtube.com.evil.test/shorts/'+id+' https://youtu.be/bad https://example.org/img.png');
  assert.equal(unsafe.querySelector('img'),null);
});

test('Markup, credentials, unsafe schemes and malformed links stay inert',t=>{
  const post = render(t,'<img src=x onerror=alert(1)> javascript:alert(1) data:text/html,abc https://trusted.example@evil.test https://[broken');
  assert.equal(post.querySelector('img,a'),null);
  const path = render(t,'https://example.org/%3Cscript%3E https://example.org/%zz');
  assert.equal(path.querySelector('script'),null);
  assert.equal(path.querySelector('.door-card strong').textContent,'<script>');
});

test('Non-GIPHY GIF messages remain ordinary links without embedded media',t=>{
  for (const url of ['https://tenor.com/view/thumbs-up-gif-27445827','https://giphy.com.fake.test/gifs/JIX9t2j0ZTN9S','https://blob.gifcities.org/gifcities/OZYR3IIJ6MSOSIS2K7BGFYTHIVZYW3KT.gif']) {
    const post = render(t,url);
    assert.equal(post.querySelector('img,iframe,video'),null);
    assert.equal(post.querySelector('p').hidden,false);
    assert.equal(post.querySelector('p a').href,url);
  }
});

test('GIPHY links display inline and preserve captions',t=>{
  for (const caption of ['','Hi ']) {
    const url = 'https://giphy.com/gifs/JIX9t2j0ZTN9S';
    const post = render(t,caption+url);
    assert.equal(post.querySelector('.door-gif img').src,'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif');
    assert.equal(post.querySelector('p').hidden,!caption);
  }
});
