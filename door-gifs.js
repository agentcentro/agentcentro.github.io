(() => {
  const apiKey = document.querySelector('meta[name="giphy-key"]').content;

  function searchURL(query) {
    const params = new URLSearchParams({api_key:apiKey,q:query,limit:18,rating:'g'});
    return 'https://api.giphy.com/v1/gifs/search?'+params;
  }

  function media(value) {
    return typeof value==='string' && /^https:\/\/media[0-4]?\.giphy\.com\/media\//.test(value);
  }

  function matches(rows) {
    const items = [];
    for (const row of rows) {
      const preview = row?.images?.fixed_width?.url;
      const full = row?.images?.downsized?.url || row?.images?.original?.url;
      if (!media(preview) || !media(full) || !/^[a-zA-Z0-9]{5,64}$/.test(row.id || '')) continue;
      // Only the public share link goes into message history.
      items.push({preview,full,link:'https://giphy.com/gifs/'+row.id,title:row.title});
    }
    return items;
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
        <input type="search" maxlength="64" placeholder="Search GIPHY" aria-label="Search GIFs" autocomplete="off">
        <button type="button" class="icon" aria-label="Close GIF picker">×</button>
      </form>
      <div class="gif-chips" role="group" aria-label="Quick searches"></div>
      <div class="gif-results" aria-label="GIF results" role="group"></div>
      <div class="gif-foot">
        <span role="status"></span>
        <a class="giphy" href="https://giphy.com/" target="_blank" rel="noopener noreferrer" title="Open GIPHY"><img width="116" src="assets/powered-by-giphy.png" alt="Powered by GIPHY"></a>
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
      items.forEach(({preview,full,link,title},index)=>{
        const button = document.createElement('button');
        button.type = 'button';
        const image = document.createElement('img');
        image.alt = title || query+' GIF '+(index+1);
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.onerror = () => {
          if (!results.contains(button)) return;
          button.remove();
          if (!results.childElementCount) status.textContent = 'Images unavailable. Try another search.';
        };
        image.src = preview;
        button.append(image);
        button.onclick = () => {
          if (!results.contains(button)) return;
          close();
          onPick(link,full);
        };
        results.append(button);
      });
    }

    async function search(query) {
      const task = current = new AbortController();
      const timeout = setTimeout(()=>task.abort(),12000);
      try {
        const response = await fetch(searchURL(query),{
          signal:task.signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'
        });
        if (response.status===429 && current===task) {
          status.textContent = 'Search limit reached. Open GIPHY and paste a link.';
          return;
        }
        if (!response.ok) throw Error();
        const rows = await response.json();
        if (current===task) draw(matches(rows.data),query);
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
      panel.querySelector('.giphy').href = query ? 'https://giphy.com/search/'+encodeURIComponent(query.replace(/\s+/g,'-')) : 'https://giphy.com/';
      for (const chip of chips.children) {
        chip.setAttribute('aria-pressed',String(chip.textContent.toLowerCase()===query.toLowerCase()));
      }
      if (!query) {
        status.textContent = 'Search GIFs or choose a suggestion.';
        return;
      }
      status.textContent = 'Searching…';
      if (immediate) search(query);
      else delay = setTimeout(()=>search(query),700);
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
