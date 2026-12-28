(() => {
  const groups = [
    ['People','😀', '😀 grin|😃 smile|😄 happy|😁 beam|😆 laughing|😅 sweat|😂 joy tears laugh|🤣 rofl laugh|🥲 smiling tear|🥰 love hearts|😍 heart eyes|🤩 star struck|😘 kiss|😇 angel|🙂 smile|🙃 upside down|😉 wink|😋 yum|😛 tongue|😜 silly|🤪 crazy|😎 cool sunglasses|🥳 party|😏 smirk|😐 neutral|😶 silent|🙄 roll eyes|😬 grimace|🫠 melting|🤔 think|🤫 shush|🫡 salute|🤭 giggle|😴 sleep|🤤 drool|😔 sad|🥺 please|😭 sob cry|😤 steam|😡 angry rage|😩 weary|😱 scream|😮 wow|🤯 mind blown|😳 blush|🤡 clown|💀 skull dead|👻 ghost|👀 eyes look|👍 thumbs up like yes|👎 thumbs down dislike|👏 clap|🙌 raised hands|🙏 pray thanks|🤝 handshake|👋 wave|💪 strong flex|✌️ peace|🤞 fingers crossed|☝️ point up|👌 ok|🫶 heart hands|🫵 you|🤙 call me|👊 fist bump'],
    ['Nature','🌿','🐶 dog|🐱 cat|🐭 mouse|🐰 bunny|🦊 fox|🐻 bear|🐼 panda|🐸 frog|🐵 monkey|🐐 goat best|🦅 eagle|🐝 bee|🦋 butterfly|🐢 turtle|🐍 snake|🐙 octopus|🦈 shark|🐉 dragon|🌹 rose|🥀 wilted|🌸 flower|🌿 leaf|🍀 luck|🌎 earth|🌙 moon|☀️ sun|🌈 rainbow|⚡ lightning|🔥 fire lit|❄️ snow|🌊 wave'],
    ['Food','🍕','🍎 apple|🍉 watermelon|🍌 banana|🍓 strawberry|🍒 cherry|🥑 avocado|🍔 burger|🍟 fries|🍕 pizza|🌮 taco|🍜 noodles|🍣 sushi|🍿 popcorn|🍩 donut|🍪 cookie|🎂 cake birthday|🍫 chocolate|☕ coffee|🧃 juice'],
    ['Games','🎮','🎮 gaming controller|🕹️ joystick|🎯 target aim|🏆 trophy win|🥇 first gold|🥈 silver|🥉 bronze|⚽ soccer|🏀 basketball|🏈 football|🎲 dice|🧩 puzzle|♟️ chess|🎤 mic|🎵 music note|🎶 notes music|🎧 headphones|🎸 guitar|🎨 art|🎬 movie|🎉 party celebrate'],
    ['Travel','🚀','🚀 rocket|🛸 ufo|✈️ plane|🚁 helicopter|🚗 car|🏎️ race|🚲 bike|🚂 train|🚢 ship|🏠 home|🏰 castle|🏝️ island|🌋 volcano|🌌 galaxy|🌃 city|🌅 sunrise'],
    ['Objects','💡','💡 idea light|📷 camera|💻 laptop|📱 phone|🖥️ computer|⌨️ keyboard|🔑 key|🔒 lock|🚪 door|🔔 bell|📢 shout|⏰ alarm|⏳ time|📌 pin|📸 flash|💎 gem diamond|👑 crown king|🎁 gift|🗡️ sword|🛡️ shield|💣 bomb|💥 boom'],
    ['Symbols','❤️','❤️ red heart love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|🤍 white heart|🩷 pink heart|💔 broken heart|💕 hearts|💯 hundred 100|✅ check yes|❌ cross no|❓ question|❗ exclamation|⚠️ warning|🚫 forbidden|⭐ star|✨ sparkles|💫 dizzy|💤 sleep|💢 anger|♻️ recycle|➕ plus|➖ minus|🔴 red|🔵 blue|🟣 purple|🏁 finish']
  ];
  const key = emoji=>emoji.replace('\uFE0F','');
  const entries = new Map();
  for (const group of groups) group[2]=group[2].split('|').map(item=>{
    const [emoji,...words]=item.split(' ');
    const entry={emoji,name:words.join(' '),id:key(emoji)};
    entries.set(entry.id,entry);
    return entry;
  });
  const defaults=['❤️','👍','💯','👎','🎶','👀','❌','✅','😩','😆','☝️','🔥'].map(key);
  const storage='door.reactions.v1';
  const uses=new Map();
  try {
    for (const [id,n] of JSON.parse(localStorage.getItem(storage)||'[]')) {
      if (entries.has(id) && Number.isSafeInteger(n)) uses.set(id,n);
    }
  } catch {}
  function remember(id) {
    uses.set(id,(uses.get(id)||0)+1);
    try { localStorage.setItem(storage,JSON.stringify([...uses])); } catch {}
  }
  function el(tag,cls,text) {
    const n=document.createElement(tag);
    n.className=cls;
    if (text) n.textContent=text;
    return n;
  }
  window.createDoorReactions = send=>{
    const panel=el('dialog','reaction-picker');
    panel.setAttribute('aria-label','Choose a reaction');
    panel.innerHTML=`
      <div class="reaction-top"><input type="search" aria-label="Search reactions" placeholder="Find the perfect reaction" autocomplete="off" maxlength="60"><button aria-label="Close reactions">×</button></div>
      <nav aria-label="Reaction categories"></nav>
      <div class="reaction-results"></div>
      <div class="reaction-preview"></div>`;
    document.body.append(panel);
    const input=panel.querySelector('input'), nav=panel.querySelector('nav');
    const results=panel.querySelector('.reaction-results'), preview=panel.querySelector('.reaction-preview');
    let current;
    const close=()=>{ if(panel.open) panel.close(); current=null; };
    panel.querySelector('button').onclick=close;
    panel.oncancel=()=>{current=null;};
    panel.onclick=e=>{if(e.target===panel)close();};
    function select(message,id) {
      const active=!message.reactions?.some(r=>r.emoji===id && r.mine);
      if(active) remember(id);
      close();
      send({op:'react',seq:message.seq,emoji:id,active});
    }
    function show(entry) {
      preview.replaceChildren(el('span','',entry.emoji),el('strong','',':'+entry.name.replaceAll(' ','_')+':'));
    }
    function draw() {
      const q=key(input.value.trim().toLowerCase()).replace(/[:_]/g,' ').trim();
      const ids=[...new Set([...uses.keys(),...defaults])].sort((a,b)=>(uses.get(b)||0)-(uses.get(a)||0));
      const sections=q ? [['Search results','',Array.from(entries.values()).filter(e=>e.id===q || e.name.includes(q))]]
        : [['Frequently used','🕒',ids.slice(0,12).map(id=>entries.get(id))],...groups];
      results.replaceChildren();
      preview.replaceChildren();
      let first;
      sections.forEach(([title,,items])=>{
        const section=el('section','');
        section.append(el('h3','',title));
        for(const entry of items){
          first ||= entry;
          const button=el('button','',entry.emoji);
          button.title=entry.name;
          button.setAttribute('aria-label',entry.name);
          button.setAttribute('aria-pressed',String(current.reactions?.some(r=>r.mine && r.emoji===entry.id)||false));
          button.onpointerenter=button.onfocus=()=>show(entry);
          button.onclick=()=>select(current,entry.id);
          section.append(button);
        }
        results.append(section);
      });
      if(first) show(first);
      else results.append(el('p','','No matching emoji.'));
      results.scrollTop=0;
    }
    input.oninput=draw;
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){
        e.preventDefault();
        results.querySelector('button')?.click();
      }
      if(e.key==='ArrowDown'){e.preventDefault();results.querySelector('button')?.focus();}
    };
    [['Frequently used','🕒'],...groups].forEach(([title,icon],index)=>{
      const b=el('button','',icon);
      b.title=title;
      b.setAttribute('aria-label',title);
      b.onclick=()=>{
        if(input.value){input.value='';draw();}
        results.scrollTop=results.children[index].offsetTop;
      };
      nav.append(b);
    });
    results.onscroll=()=>{
      let index=0;
      Array.from(results.children).forEach((s,i)=>{if(s.offsetTop<=results.scrollTop+8)index=i;});
      Array.from(nav.children).forEach((n,i)=>n.setAttribute('aria-current',String(!input.value&&index===i)));
    };
    function open(message,button) {
      current=message;
      input.value='';
      draw();
      panel.showModal();
      const rect=button.getBoundingClientRect();
      panel.style.left=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,rect.right-panel.offsetWidth))+'px';
      panel.style.top=Math.max(8,Math.min(innerHeight-panel.offsetHeight-8,rect.bottom+6))+'px';
      results.onscroll();
      if(innerWidth>600) input.focus();
    }
    return {close, sync(data) {
      if(!current)return;
      current=data.messages.find(m=>m.seq===current.seq);
      if(!current||data.muted)close();
    }, attach(article,body,message,muted) {
      const list=el('div','reaction-list');
      for(const reaction of message.reactions||[]){
        const entry=entries.get(reaction.emoji);
        const button=el('button','reaction-count');
        button.append(el('span','',entry?.emoji||reaction.emoji),document.createTextNode(String(reaction.count)));
        button.setAttribute('aria-pressed',String(reaction.mine));
        button.title=(reaction.mine?'Remove':'Add')+' reaction · '+(entry?.name||reaction.emoji);
        button.disabled=muted&&!reaction.mine;
        button.onclick=()=>select(message,reaction.emoji);
        list.append(button);
      }
      if(list.childElementCount)body.append(list);
      if(muted)return;
      const trigger=el('button','reaction-add icon');
      trigger.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11a9 9 0 1 1-8-8M8 14q4 5 8 0M9 9h.1m5.9 0h.1M19 2v6m-3-3h6"/></svg>';
      trigger.setAttribute('aria-label','Add reaction to '+message.username+'’s message');
      trigger.setAttribute('aria-haspopup','dialog');
      trigger.title='Add reaction';
      trigger.onclick=()=>open(message,trigger);
      article.append(trigger);
    }};
  };
})();
