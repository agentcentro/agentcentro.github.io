(() => {
  const gifURL = /^https:\/\/blob\.gifcities\.org\/gifcities\/[A-Z2-7]{32}\.gif$/;
  const videoHosts = new Set(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com']);

  function gifImage(url) {
    if (url.protocol!=='https:' || url.port) return;
    if (gifURL.test(url.href) || /^https:\/\/nekos\.best\/api\/v2\/[a-z]+\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.gif$/.test(url.href)) return url.href;
    if (/^media\d?\.tenor\.com$/.test(url.hostname) &&
        /^\/[\w-]+\/[\w.-]+\.gif$/i.test(url.pathname)) return url.origin+url.pathname;
    let match;
    if (['giphy.com','www.giphy.com'].includes(url.hostname))
      match = url.pathname.match(/^\/gifs\/(?:[\w-]+-)?([a-zA-Z0-9]{5,64})\/?$/);
    else if (/^media[0-4]?\.giphy\.com$/.test(url.hostname))
      match = url.pathname.match(/^\/media\/(?:[\w-]+\/)?([a-zA-Z0-9]{5,64})\/giphy\.gif$/);
    else if (url.hostname==='i.giphy.com')
      match = url.pathname.match(/^\/([a-zA-Z0-9]{5,64})\.gif$/);
    if (match) return 'https://media.giphy.com/media/'+match[1]+'/giphy.gif';
  }

  function tenorCard(url) {
    if (!['https://tenor.com','https://www.tenor.com'].includes(url.origin)) return;
    const match = url.pathname.match(/^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(?:view\/(?:[\w-]+-)?|embed\/)(\d{5,20})\/?$/);
    if (!match) return;
    const card = document.createElement('div');
    card.className = 'door-card door-tenor';
    const frame = document.createElement('iframe');
    frame.title = 'Tenor GIF';
    frame.loading = 'lazy';
    frame.referrerPolicy = 'no-referrer';
    // Tenor needs its own origin to initialize the video player.
    frame.setAttribute('sandbox','allow-scripts allow-same-origin');
    frame.src = 'https://tenor.com/embed/'+match[1];
    const link = anchor(url,'door-link');
    link.textContent = 'Open on Tenor ↗';
    card.append(frame,link);
    return card;
  }

  function videoInfo(url) {
    if (url.port) return;
    const [,route,segment] = url.pathname.split('/');
    let id, shorts = false;
    if (url.hostname==='youtu.be') id = route;
    else if (videoHosts.has(url.hostname)) {
      if (route==='watch') id = url.searchParams.get('v');
      if (['shorts','live','embed'].includes(route)) {
        shorts = route==='shorts';
        id = segment;
      }
    }
    if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return {id,shorts};
  }

  function anchor(url,className) {
    const link = document.createElement('a');
    link.className = className;
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.referrerPolicy = 'no-referrer';
    link.dir = 'ltr';
    return link;
  }

  function previewImage(card,src) {
    const image = document.createElement('img');
    image.referrerPolicy = 'no-referrer';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.alt = '';
    image.onerror = () => {
      card.classList.add('door-media-error');
      image.remove();
    };
    image.src = src;
    card.append(image);
  }

  function pathLabel(url) {
    const path = url.pathname.split('/').filter(Boolean).join(' / ');
    if (!path) return 'Open website';
    try { return decodeURIComponent(path).replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,''); }
    catch { return path; }
  }

  function cardFor(url,gif) {
    const card = anchor(url,'door-card');
    const title = document.createElement('strong');
    if (gif) {
      card.classList.add('door-gif');
      title.textContent = 'Open GIF on '+url.hostname;
      card.append(title);
      previewImage(card,gif);
      return card;
    }
    const host = document.createElement('small');
    host.textContent = url.host;
    card.append(host,title);
    const video = videoInfo(url);
    if (video) {
      card.classList.add('door-video');
      title.textContent = video.shorts ? 'Watch on YouTube Shorts' : 'Watch on YouTube';
      previewImage(card,'https://i.ytimg.com/vi/'+video.id+'/hqdefault.jpg');
    } else {
      // Never contact an arbitrary destination just to show its preview.
      title.textContent = pathLabel(url);
    }
    return card;
  }

  function trimEnd(token) {
    // Preserve the balanced parentheses in links such as Wikipedia titles.
    const pairs = {')':'(',']':'[','}':'{'};
    let value = token;
    while (value) {
      const last = value.at(-1);
      const open = pairs[last];
      if (open ? value.split(last).length<=value.split(open).length : !/[.,?!;:'’”»…]/.test(last)) break;
      value = value.slice(0,-1);
    }
    return value;
  }

  window.renderDoorLinks = function(body,text) {
    const paragraph = document.createElement('p');
    const previews = new Map();
    let cursor = 0;
    for (const match of text.matchAll(/(?:https?:\/\/|www\.)[^\s<>"\x60]+/gi)) {
      if (match.index && !/[\s([{"'<“‘]/.test(text[match.index-1])) continue;
      const raw = trimEnd(match[0]);
      if (/[\\\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(raw)) continue;
      let url;
      try { url = new URL(/^www\./i.test(raw) ? 'https://'+raw : raw); }
      catch { continue; }
      if (!['https:','http:'].includes(url.protocol) || url.username || url.password) continue;
      const inline = anchor(url,'door-link');
      inline.textContent = raw;
      paragraph.append(text.slice(cursor,match.index),inline);
      cursor = match.index+raw.length;
      if (previews.size<3 && !previews.has(url.href)) {
        const gif = gifImage(url);
        const tenor = tenorCard(url);
        if ((gif || tenor) && raw===text.trim()) paragraph.hidden = true;
        previews.set(url.href,tenor || cardFor(url,gif));
      }
    }
    paragraph.append(text.slice(cursor));
    body.append(paragraph,...previews.values());
  };
})();
