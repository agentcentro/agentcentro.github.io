(() => {
  const endpoint = 'https://gifcities.archive.org/api/v1/gifsearch';

  // Prefer chat-sized images over the tiny badges and dividers in the archive.
  function matches(rows) {
    const unique = new Map();
    for (const {checksum,width,height} of rows) {
      if (typeof checksum!=='string' || !/^[A-Z2-7]{32}$/.test(checksum) || unique.has(checksum)) continue;
      if (!Number.isInteger(width) || !Number.isInteger(height) || Math.min(width,height)<16 ||
          Math.max(width,height)>1600 || width>height*4 || height>width*4) continue;
      unique.set(checksum,Math.min(128,width,height));
    }
    return [...unique].sort((a,b)=>b[1]-a[1]).slice(0,36).map(([id])=>id);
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
        <input type="search" maxlength="64" placeholder="Search GIFs" aria-label="Search GIFs" autocomplete="off">
        <button type="button" class="icon" aria-label="Close GIF picker">×</button>
      </form>
      <div class="gif-chips" role="group" aria-label="Quick searches"></div>
      <div class="gif-results" aria-label="GIF results" role="group"></div>
      <div class="gif-foot">
        <span role="status"></span>
        <a href="https://gifcities.org/" target="_blank" rel="noopener noreferrer" title="GifCities by the Internet Archive">GifCities ↗</a>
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
      items.forEach((id,index)=>{
        const url = 'https://blob.gifcities.org/gifcities/'+id+'.gif';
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
        const url = new URL(endpoint);
        url.search = new URLSearchParams({q:query,limit:100});
        const response = await fetch(url.href,{
          signal:task.signal,credentials:'omit',referrerPolicy:'no-referrer'
        });
        if (!response.ok) throw Error();
        const rows = await response.json();
        if (current===task) draw(matches(rows),query);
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
      for (const chip of chips.children) {
        chip.setAttribute('aria-pressed',String(chip.textContent.toLowerCase()===query.toLowerCase()));
      }
      if (!query) {
        status.textContent = 'Type a search or choose a suggestion.';
        return;
      }
      status.textContent = 'Searching…';
      if (immediate) search(query);
      else delay = setTimeout(()=>search(query),400);
    }

    for (const word of ['Happy','Laugh','Dance','Wow','Cats']) {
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
