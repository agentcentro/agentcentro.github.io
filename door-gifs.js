(() => {
  const reactions = new Set(('lurk sleep clap shrug stare wave poke confused smile wink sip blush smug tickle yeet think highfive feed wag bite teehee shocked bleh bored nom nya yawn facepalm cuddle kick happy carry hug bonk pat angry spin shake run nod nope kiss dance punch handshake slap cry pout blowkiss handhold salute thumbsup laugh tableflip').split(' '));
  const aliases = new Map(Object.entries({
    lol:'laugh', lmao:'laugh', funny:'laugh', wow:'shocked', omg:'shocked', sad:'cry',
    rage:'angry', gg:'thumbsup', hi:'wave', bye:'wave', idk:'shrug', yes:'nod', no:'nope'
  }));

  function searchURL(query) {
    const word = query.toLowerCase().replace(/\s/g,'');
    const action = aliases.get(word) || word;
    const base = 'https://nekos.best/api/v2/';
    if (reactions.has(action)) return base+action+'?amount=12';
    return base+'search?'+new URLSearchParams({query,type:2,amount:12});
  }

  function matches(rows) {
    const unique = new Set();
    for (const {url} of rows) {
      if (typeof url==='string' && /^https:\/\/nekos\.best\/api\/v2\/[a-z]+\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.gif$/.test(url)) unique.add(url);
    }
    return [...unique].slice(0,12);
  }

  window.createDoorGifs = function (onPick,beforeOpen) {
    const toggle = document.querySelector('#gif-toggle');
    const panel = document.querySelector('#gif-picker');
    toggle.title = 'Choose a GIF';
    toggle.setAttribute('aria-label','Choose a GIF');
    toggle.setAttribute('aria-haspopup','dialog');
    panel.setAttribute('role','dialog');
    panel.setAttribute('aria-label','Choose a GIF');
    panel.innerHTML = `
      <form class="gif-search" role="search">
        <input type="search" maxlength="64" placeholder="Search reactions or anime" aria-label="Search GIFs" autocomplete="off">
        <button type="button" class="icon" aria-label="Close GIF picker">×</button>
      </form>
      <div class="gif-chips" role="group" aria-label="Quick searches"></div>
      <div class="gif-results" aria-label="GIF results" role="group"></div>
      <div class="gif-foot">
        <span role="status"></span>
        <a href="https://docs.nekos.best/legal/tos" target="_blank" rel="noopener noreferrer" title="Ages 13+ · Noncommercial use">nekos.best 13+ ↗</a>
        <a class="tenor" href="https://tenor.com/" target="_blank" rel="noopener noreferrer" title="Find a GIF on Tenor and paste its link in chat">Tenor ↗</a>
      </div>`;
    const form = panel.querySelector('form');
    const input = form.querySelector('input');
    const chips = panel.querySelector('.gif-chips');
    const results = panel.querySelector('.gif-results');
    const status = panel.querySelector('[role="status"]');
    let delay, current;

    function cancel() {
      clearTimeout(delay);
      current?.abort();
      current = null;
      results.replaceChildren();
      results.scrollTop = 0;
      status.textContent = '';
    }

    function close() {
      cancel();
      panel.hidden = true;
      toggle.setAttribute('aria-expanded','false');
      input.value = '';
    }

    function draw(items,query) {
      if (!items.length) {
        status.textContent = 'No matches. Try a different word.';
        return;
      }
      status.textContent = 'Pick a GIF to add it to your message.';
      items.forEach((url,index)=>{
        const button = document.createElement('button');
        button.type = 'button';
        const image = document.createElement('img');
        image.alt = query+' GIF '+(index+1);
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.onerror = () => {
          if (!results.contains(button)) return;
          button.remove();
          if (!results.childElementCount) status.textContent = 'Images unavailable. Try another search.';
        };
        image.src = url;
        button.append(image);
        button.onclick = () => {
          if (!results.contains(button)) return;
          close();
          onPick(url);
        };
        results.append(button);
      });
    }

    async function search(query) {
      const task = current = new AbortController();
      const timeout = setTimeout(()=>task.abort(),12000);
      try {
        const response = await fetch(searchURL(query),{
          signal:task.signal,credentials:'omit',referrerPolicy:'no-referrer'
        });
        if (!response.ok) throw Error();
        const rows = await response.json();
        if (current===task) draw(matches(rows.results),query);
      } catch {
        if (current===task) status.textContent = 'Search failed. Press Enter to retry.';
      } finally {
        clearTimeout(timeout);
        if (current===task) current = null;
      }
    }

    function find(immediate) {
      cancel();
      const query = input.value.trim();
      panel.querySelector('.tenor').href = query ? 'https://tenor.com/search/'+encodeURIComponent(query.replace(/\s+/g,'-'))+'-gifs' : 'https://tenor.com/';
      for (const chip of chips.children) {
        chip.setAttribute('aria-pressed',String(chip.textContent.toLowerCase()===query.toLowerCase()));
      }
      if (!query) {
        status.textContent = 'Search here or paste a Tenor link in chat.';
        return;
      }
      status.textContent = 'Searching…';
      if (immediate) search(query);
      else delay = setTimeout(()=>search(query),400);
    }

    for (const word of ['Happy','Laugh','Dance','Wow','Wave']) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = word;
      chip.onclick = () => { input.value = word; find(true); };
      chips.append(chip);
    }
    form.onsubmit = event => { event.preventDefault(); find(true); };
    input.oninput = event => { if (!event.isComposing) find(false); };
    form.querySelector('button').onclick = () => { close(); toggle.focus(); };
    toggle.onclick = () => {
      if (!panel.hidden) return close();
      beforeOpen?.();
      panel.hidden = false;
      toggle.setAttribute('aria-expanded','true');
      find(false);
      input.focus();
    };
    panel.addEventListener('keydown',event=>{
      if (event.key==='ArrowDown' && event.target===input && results.firstElementChild) {
        event.preventDefault();
        results.firstElementChild.focus();
      }
    });
    document.addEventListener('keydown',event=>{
      if (event.key!=='Escape' || panel.hidden) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      toggle.focus();
    },true);
    document.addEventListener('click',event=>{
      if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) close();
    });
    return {close};
  };
})();
