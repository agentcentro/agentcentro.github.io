(() => {
  const find = selector => document.querySelector(selector);
  const feed = find('#door-feed');
  const note = find('#door-note');
  const controls = find('#door-controls');
  const form = find('#door-compose');
  const input = find('#message');
  const send = find('#door-send');
  const profile = find('#door-user');
  const search = find('#search');
  const searchButton = find('#search-toggle');
  const emoji = find('#emoji');
  const picker = find('#emoji-list');
  const rules = find('[data-topic="rules"]');
  const rulesPanel = find('#door-rules');
  const rulesText = `1. Do not harass anyone within the clan or outside the clan
2. Nsfw is not tolerated. Do not post nsfw or any references towards it
3. Do not impersonate other members.
4. Do not make any inappropriate jokes towards people or their life issues if they have any
5. Dont waste our time,
6. Do not dox any participants in the clan (as one of the members here had experienced it)





If a rule is broken. you will be banned from the clan permenantly
(if its harassment then you will be penalized by mute)`;
  const [numbered,consequence] = rulesText.split(/\n{2,}/);
  for (const line of numbered.split('\n')) find('#rules-copy').append(element('p',line));
  find('#rules-copy').append(element('div',consequence,'consequence'));
  const general = find('[data-topic="general"]');
  const meeting = find('[data-topic="meeting-corridor"]');
  const sidebar = find('#sidebar');
  const participants = find('#participants-panel');
  const peopleButton = find('#participants-toggle');
  const channelsButton = find('#channels-toggle');
  const mobile = window.matchMedia?.('(max-width: 760px)');
  const overlay = window.matchMedia?.('(max-width: 1010px)');
  let showPeople = !overlay?.matches;
  let showNav = false;
  const drafts = new Map();
  const attachments = new Map();
  const reactions = window.createDoorReactions(update);
  const photos = new Map();
  const fileInput = find('#image-file');
  const notice = find('#image-notice');
  const viewer = document.createElement('dialog');
  viewer.id = 'image-view';
  viewer.setAttribute('aria-label','Shared image');
  const closeViewer = document.createElement('button');
  closeViewer.textContent = 'Close ×';
  viewer.append(closeViewer);
  viewer.onclick = () => viewer.close();
  viewer.onclose = () => viewer.replaceChildren(closeViewer);
  document.body.append(viewer);
  let preparation = 0, preparing = false;
  const dropHint = document.createElement('div');
  const textOnlyNotice = 'Waiting members can send text only. Remove images, GIFs and links to send.';
  function textOnly() { return player?.status==='Waiting'; }
  function canMeet(user) {
    return user?.status==='Approved' && user.specialRole?.section!=='hanah';
  }
  function containsLink(text) {
    const clean = text.normalize('NFKC').replace(/[\u200b-\u200d\u2060\ufeff]/g,'').replace(/\u3002/g,'.');
    return /https?:\/\/|ftp:\/\/|www\.|[\p{L}\d_-]+\.[a-z]{2,}\b|(?:\d{1,3}\.){3}\d{1,3}\b/iu.test(clean);
  }
  dropHint.id='image-drop';
  dropHint.hidden=true;
  dropHint.textContent='Drop an image or GIF to attach';
  document.body.append(dropHint);
  function imageNotice(message) {
    notice.hidden = !message;
    notice.textContent = message;
  }
  function attach(preview,link) {
    if (textOnly()) return imageNotice(textOnlyNotice);
    attachments.set(topic,link ? {link,preview} : {preview,upload:true});
    showAttachment();
    updateInput();
    input.focus();
  }
  function readGif(file) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(reader.error);
      reader.onload=()=>resolve(reader.result);
      reader.readAsDataURL(file);
    });
  }
  async function prepareImage(file,url) {
    if ((!file && !url) || controls.hidden) return;
    if (textOnly()) return imageNotice(textOnlyNotice);
    if (request && !request.poll) return imageNotice('Wait for the current message to finish, then try again.');
    const current = ++preparation;
    preparing=true;
    updateInput();
    imageNotice('Preparing preview…');
    let bitmap;
    try {
      if (url) {
        const gif=window.doorGifPreview?.(url);
        if (gif) return attach(gif,url.href);
        const result=await fetch(url.href,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)});
        if (!result.ok || Number(result.headers.get('content-length'))>10*1024*1024) throw Error();
        file=await result.blob();
        if (current!==preparation) return;
      }
      // Some file pickers and browser drags supply an empty or generic MIME type.
      const signature=await file.slice(0,6).text?.();
      if (current!==preparation) return;
      if (/^GIF8[79]a$/.test(signature) || file.type==='image/gif' || /\.gif$/i.test(file.name)) {
        if (file.size>2*1024*1024) return imageNotice('Choose a GIF up to 2 MB.');
        const preview=await readGif(file.slice(0,file.size,'image/gif'));
        if (current!==preparation) return;
        const check=new Image();
        check.src=preview;
        await check.decode();
        if (current!==preparation) return;
        if (Math.max(check.naturalWidth,check.naturalHeight)>1280)
          return imageNotice('Choose a GIF up to 1280 pixels on each side.');
        return attach(preview);
      }
      if ((!['image/jpeg','image/png','image/webp'].includes(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) || file.size>10*1024*1024)
        return imageNotice('Choose a PNG, JPEG or WebP up to 10 MB, or a GIF up to 2 MB.');
      bitmap = await createImageBitmap(file);
      if (current!==preparation) return;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      let scale = Math.min(1,1024/Math.max(bitmap.width,bitmap.height));
      for (let n=0;n<6;n++,scale*=0.8) {
        canvas.width = Math.max(1,Math.round(bitmap.width*scale));
        canvas.height = Math.max(1,Math.round(bitmap.height*scale));
        ctx.fillStyle = '#fff';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
        const preview = canvas.toDataURL('image/jpeg',0.84);
        if (preview.length<=196631) return attach(preview);
      }
      throw Error();
    } catch {
      if (current===preparation) imageNotice(url ? 'Could not load this picture. Save it and drop the file here.' :
        'Could not prepare this image. Choose another file.');
    } finally {
      bitmap?.close();
      if (current===preparation) { preparing=false; updateInput(); }
    }
  }
  function canDrop(data) {
    return data && (data.files?.length || Array.from(data.items || []).some(item=>item.kind==='file') ||
      Array.from(data.types || []).some(type=>['Files','text/uri-list','text/html','text/plain','text/x-moz-url'].includes(type)));
  }
  function hideDrop() { dropHint.hidden=true; }
  function showDrop(event) {
    if (!canDrop(event.dataTransfer)) return;
    if (event.target===input && !Array.from(event.dataTransfer.types || []).some(t=>t!=='text/plain')) return;
    event.preventDefault();
    const blocked=controls.hidden || textOnly() || document.querySelector('dialog[open]');
    event.dataTransfer.dropEffect=blocked?'none':'copy';
    dropHint.hidden=!!blocked;
  }
  window.addEventListener('dragenter',showDrop,true);
  window.addEventListener('dragover',showDrop,true);
  document.addEventListener('dragleave',event=>{if (!event.relatedTarget) hideDrop();});
  window.addEventListener('blur',hideDrop);
  document.addEventListener('dragend',hideDrop);
  window.addEventListener('drop',event=>{
    hideDrop();
    const data=event.dataTransfer;
    if (!canDrop(data)) return;
    const files=data.files?.length ? data.files : Array.from(data.items || [])
      .filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter(Boolean);
    const get=type=>data.getData?.(type) || '';
    // A linked picture often provides the page URL and the actual image separately.
    const template=document.createElement('template');
    template.innerHTML=get('text/html');
    const src=template.content.querySelector('img[src]')?.getAttribute('src');
    const link=src || get('text/uri-list').split(/\r?\n/).find(line=>line && !line.startsWith('#')) ||
      get('text/x-moz-url').split('\n')[0] || get('text/plain').trim();
    if (!files.length && !src && !/^(https?:|data:image\/)/i.test(link)) return;
    event.preventDefault();
    if (controls.hidden || document.querySelector('dialog[open]')) return;
    if (files.length>1) return imageNotice('Drop one image or GIF at a time.');
    if (files.length && files[0].size) return prepareImage(files[0]);
    let url;
    try { url=new URL(link); } catch { return imageNotice('Use + to choose an image or GIF from your device.'); }
    if (/^data:image\/(gif|png|jpeg|webp);base64,/i.test(link) ||
        (url.protocol==='https:' && !url.username && !url.password &&
        (src || window.doorGifPreview?.(url) || /\.(png|jpe?g|webp|gif)$/i.test(url.pathname)))) {
      prepareImage(null,url);
    } else imageNotice('Drop an image file or a direct HTTPS image link.');
  },true);
  find('#add-image').onclick = () => fileInput.click();
  fileInput.onchange = () => { prepareImage(fileInput.files[0]); fileInput.value=''; };
  input.addEventListener('paste',event=>{
    const file = event.clipboardData?.files[0];
    if (file) { event.preventDefault(); prepareImage(file); }
  });
  const profiles = new Map();
  const editor = window.createDoorProfile(values => update({op:'profile',...values}),avatar);
  const gifs = window.createDoorGifs((link,preview)=>{
    if (controls.hidden) return;
    attach(preview,link);
  },()=>setPicker(false));
  const owner = '3EPE-A88B-HUHY-2JP2';
  const clock = new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
  const calendar = new Intl.DateTimeFormat(undefined,{month:'long',day:'numeric',year:'numeric'});
  let topic = 'general';
  let token, request, timer, snapshot, player, historyData;
  const alerts = window.createDoorNotifications(scheduleRead);
  const voice = window.createDoorVoice?.(avatar);
  let voiceActive=false;
  function scheduleRead() {
    clearTimeout(timer);
    if (request || (document.hidden && !alerts.enabled())) return;
    timer = setTimeout(()=>update(),document.hidden ? 15000 : 3500);
  }
  let online = new Set(), presenceTimeout;

  function markPresence(icon) {
    const connected = online.has(icon.dataset.speaker);
    icon.dataset.online = String(connected);
    icon.title = connected ? 'Online' : 'Offline';
    icon.setAttribute('aria-label',icon.title);
  }

  function showPresence(speakers) {
    clearTimeout(presenceTimeout);
    online = new Set(Array.isArray(speakers) && navigator.onLine!==false ? speakers : []);
    document.querySelectorAll('.avatar[data-speaker]').forEach(markPresence);
    if (online.size) presenceTimeout = setTimeout(()=>showPresence([]),45000);
  }

  function element(tag,text,className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function connection(state) {
    if (state!=='Connected') showPresence([]);
    find('#connection').textContent = state;
    find('#connection').dataset.live = String(state==='Connected');
  }

  // Narrow screens use one drawer at a time. Desktop panels stay beside chat.
  function panels() {
    const navOpen = mobile?.matches && showNav;
    const listOpen = showPeople && !!player && !navOpen;
    const listDrawer = overlay?.matches && listOpen;
    sidebar.hidden = Boolean(mobile?.matches && !navOpen);
    participants.hidden = !listOpen;
    peopleButton.disabled = !player;
    peopleButton.setAttribute('aria-expanded',String(listOpen));
    find('#sidebar-toggle').setAttribute('aria-expanded',String(!!navOpen));
    find('#shade').hidden = !navOpen && !listDrawer;
    sidebar.inert = !!listDrawer;
    find('#door header').inert = find('.chat').inert = !!(listDrawer || navOpen);
  }

  function closeDrawer() {
    const nav = showNav;
    showNav = false;
    if (overlay?.matches) showPeople = false;
    panels();
    (nav ? find('#sidebar-toggle') : peopleButton).focus();
  }

  function setChannels(open) {
    find('#topics').hidden = !open;
    channelsButton.setAttribute('aria-expanded',String(open));
  }

  function resizePanels() {
    showNav = false;
    showPeople = !overlay?.matches;
    panels();
  }

  function empty(title,description='',login=false) {
    find('#empty').hidden = !title;
    find('#empty-title').textContent = title || '';
    find('#empty-text').textContent = description;
    find('#door-login').hidden = !login;
  }

  function showAttachment() {
    preparation++;
    preparing=false;
    hideDrop();
    imageNotice('');
    const url = attachments.get(topic)?.preview;
    const image = find('#gif-draft img');
    find('#gif-draft').hidden = !url;
    if (url) image.src = url;
    else image.removeAttribute('src');
  }

  function draftText() {
    return [input.value.trim(),attachments.get(topic)?.link].filter(Boolean).join('\n');
  }

  let pauseUntil = 0, pauseTimer;
  function pauseSending(seconds) {
    pauseUntil = Date.now()+seconds*1000;
    clearTimeout(pauseTimer);
    function tick() {
      const left = Math.ceil((pauseUntil-Date.now())/1000);
      const notice = find('#repeat-notice');
      notice.hidden = left<=0;
      notice.textContent = left>0 ? 'Repeated message. You can send again in '+left+'s.' : '';
      updateInput();
      if (left>0) pauseTimer = setTimeout(tick,1000);
    }
    tick();
  }

  function updateInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(144,input.scrollHeight)+'px';
    const text = draftText();
    const restricted = textOnly() && (attachments.has(topic) || containsLink(text));
    if (restricted) imageNotice(textOnlyNotice);
    else if (notice.textContent===textOnlyNotice) imageNotice('');
    const remaining = input.maxLength-text.length;
    find('#counter').hidden = remaining>50;
    find('#counter').textContent = remaining;
    send.disabled = restricted || preparing || Date.now()<pauseUntil || (!text && !attachments.get(topic)?.upload) || remaining<0 || Boolean(request && !request.poll);
  }

  function setPicker(open) {
    if (open) gifs.close();
    picker.hidden = !open;
    emoji.setAttribute('aria-expanded',String(open));
  }

  function setSearch(open) {
    find('#search-box').hidden = !open;
    searchButton.hidden = open;
    searchButton.setAttribute('aria-expanded',String(open));
    if (open) search.focus();
    else {
      search.value = '';
      if (historyData) renderFeed(true);
    }
  }

  function setAccess() {
    const busy = request && !request.poll;
    rules.disabled = general.disabled = !player || busy;
    meeting.disabled = !canMeet(player) || busy;
    searchButton.disabled = topic==='rules' || !historyData;
    meeting.title = canMeet(player) ? 'Private clan chat' : 'This channel is unavailable for your role';
  }

  function select(next) {
    voice?.selectTopic(next);
    topic = next;
    const privateRoom = topic==='meeting-corridor';
    const reading = topic==='rules';
    rulesPanel.hidden = !reading;
    find('.conversation').hidden = reading;
    if (reading) {
      rulesPanel.scrollTop = 0;
      alerts.reset();
    }
    const label = reading ? '@rules' : privateRoom ? '@Meeting-corridor' : '@general';
    for (const button of [general,rules,meeting]) {
      button.setAttribute('aria-current',String(button.dataset.topic===topic));
    }
    find('#door-title').textContent = label;
    document.title = label+' · Door | Prestige';
    find('#door-description').textContent = reading ? 'Read only' : privateRoom ? 'Approved members only' : 'Open to all signed-in players';
    input.placeholder = 'Message '+label;
    input.setAttribute('aria-label',input.placeholder);
    input.value = '';
    snapshot = historyData = null;
    gifs.close();
    editor.close();
    profiles.clear();
    reactions.close();
    photos.clear();
    if (viewer.open) viewer.close();
    showAttachment();
    setSearch(false);
    searchButton.hidden = reading;
    setPicker(false);
    feed.replaceChildren();
    find('#participants-list').replaceChildren();
    panels();
    controls.hidden = find('#latest').hidden = true;
    note.textContent = '';
    find('#mute-notice').hidden = true;
    empty('Opening '+label+'…');
    setAccess();
  }

  function reset() {
    voice?.reset();
    alerts.reset();
    pauseSending(0);
    clearTimeout(timer);
    request?.abort();
    request = token = player = null;
    if (overlay?.matches) showPeople = false;
    drafts.clear();
    attachments.clear();
    profile.replaceChildren();
    profile.hidden = true;
    select('general');
    connection('Offline');
  }

  function changeTopic(next) {
    if (showNav) closeDrawer();
    if (next===topic || !player || (request && !request.poll)) return;
    if (next==='meeting-corridor' && !canMeet(player)) return;
    if (!controls.hidden) drafts.set(topic,input.value);
    request?.abort();
    request = null;
    select(next);
    update();
  }

  function hue(name) {
    let hash = 0;
    for (const char of name.toLowerCase()) hash = (hash*31 + char.charCodeAt(0)) % 997;
    const colors = [219,303,249,187,231,318,280,266,199,330,244];
    return colors[hash%colors.length];
  }

  function avatar(name,image,speaker) {
    const icon = element('b',null,'avatar');
    if (speaker) {
      icon.dataset.speaker = speaker;
      icon.setAttribute('role','img');
      markPresence(icon);
    } else {
      icon.setAttribute('aria-hidden','true');
    }
    if (image?.startsWith('data:image/jpeg;base64,')) {
      const picture = element('img');
      picture.alt = '';
      picture.src = image;
      icon.append(picture);
      return icon;
    }
    icon.style.setProperty('--hue',hue(name));
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const mark = document.createElementNS(svg.namespaceURI,'use');
    mark.setAttribute('href','#ghost');
    svg.append(mark);
    icon.append(svg);
    return icon;
  }

  function roleBadge(user) {
    const special = user.specialRole;
    const guest = user.status==='Guest';
    if (!special && !guest && !user.isOwner && !user.isCoOwner) return element('span',user.status,'badge '+user.status);
    const badge = special ? element('span',special.label,'badge sword-tag Special') :
      guest ? element('span','Guest','badge sword-tag Guest') :
      user.isOwner ? element('span','Owner','badge sword-tag Owner') :
      element('span','Co-owner','badge sword-tag CoOwner');
    const sword = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const icon = document.createElementNS(sword.namespaceURI,'use');
    icon.setAttribute('href',special ? '#tag-'+special.icon : guest ? '#guest-user' : '#owner-sword');
    sword.setAttribute('aria-hidden','true');
    sword.append(icon);
    badge.prepend(sword);
    return badge;
  }

  function identity(user,inChat=false) {
    const row = element('div',null,'identity');
    row.style.setProperty('--hue',hue(user.username));
    const custom = profiles.get(user.profileId);
    const name = custom?.displayName || user.username;
    const title = element('strong',name);
    title.dir = 'auto';
    if (inChat && custom) {
      const view = element('button',name,'view-profile');
      view.setAttribute('aria-label','View profile of @'+user.username);
      view.onclick = () => editor.open(user,custom);
      title.replaceChildren(view);
    }
    row.append(title);
    if (inChat && name!==user.username) row.append(element('small','@'+user.username,'handle'));
    row.append(roleBadge(user));
    return row;
  }

  function renderParticipants() {
    // Older servers can still supply message history during rollout.
    const list = find('#participants-list');
    const speakers = new Map();
    for (const user of [player,...(historyData.participants ?? historyData.messages)]) {
      const key = user.speaker || user.status+'/'+user.username.toLowerCase();
      if (!speakers.has(key)) speakers.set(key,user);
    }
    list.replaceChildren();
    for (const section of ['Approved','hanah','Guest','Waiting']) {
      const group = [...speakers.values()].filter(user=>(user.specialRole?.section || user.status)===section);
      if (!group.length) continue;
      list.append(element('h3',section+' — '+group.length,section==='hanah' ? 'hanah-section' : ''));
      const names = element('ul');
      for (const user of group.sort((a,b)=>a.username.localeCompare(b.username))) {
        const item = element('li');
        const custom = profiles.get(user.profileId);
        item.title = '@'+user.username;
        item.style.setProperty('--hue',hue(user.username));
        item.append(avatar(user.username,custom?.avatar,user.speaker),element('strong',custom?.displayName || user.username));
        if (user.specialRole || user.isOwner || user.isCoOwner || user.status==='Guest') item.append(roleBadge(user));
        if (user===player) item.append(element('small','You'));
        names.append(item);
      }
      list.append(names);
    }
    if (historyData.moderator && historyData.mutedPlayers?.length) {
      list.append(element('h3','Muted in Door — '+historyData.mutedPlayers.length));
      const mutedList = element('ul');
      for (const user of historyData.mutedPlayers) {
        const item = element('li');
        const button = element('button','Unmute','unmute');
        button.setAttribute('aria-label','Unmute @'+user.username);
        button.onclick = () => update({op:'unmute',target:user.id});
        item.title = '@'+user.username+' · '+user.id;
        item.append(element('strong','@'+user.username),button);
        mutedList.append(item);
      }
      list.append(mutedList);
    }
  }

  function post(message,continued) {
    const article = element('article');
    const body = element('div',null,'post');
    const sent = new Date(message.sent);
    const time = element('time',clock.format(sent));
    time.dateTime = message.sent;
    time.title = sent.toLocaleString();
    if (continued) {
      article.className = 'continued';
      article.setAttribute('aria-label','@'+message.username);
      article.append(time);
    } else {
      const row = identity(message,true);
      row.append(time);
      body.append(row);
      article.append(avatar(message.username,profiles.get(message.profileId)?.avatar));
    }
    if (!message.hasImage || message.text!=='[Image]') window.renderDoorLinks(body,message.text);
    const photo = message.hasImage && photos.get(String(message.seq));
    if (message.hasImage && !photo) body.append(element('span','Loading image…'));
    if (photo) {
      const button = element('button',null,'chat-photo');
      const img = document.createElement('img');
      img.alt = 'Image from '+message.username;
      img.src = photo;
      button.append(img);
      button.onclick = () => {
        viewer.replaceChildren(closeViewer,img.cloneNode());
        viewer.showModal();
      };
      body.append(button);
    }
    article.append(body);
    reactions.attach(article,body,message,player.muted);
    const moderate = historyData.moderator && message.id && message.id!==owner;
    if (message.mine || (historyData.moderator && message.id)) {
      const options = element('details');
      const toggle = element('summary','•••');
      toggle.setAttribute('aria-label','Message actions for '+message.username);
      const menu = element('div');
      function action(label,payload,question,danger=false) {
        const button = element('button',label,danger ? 'danger' : '');
        button.onclick = () => {
          options.open = false;
          if (!question || confirm(question)) update(payload);
        };
        menu.append(button);
      }
      const who = '@'+message.username;
      const target = message.id;
      if (moderate) {
        const muted = historyData.mutedPlayers?.some(user=>user.id===target);
        const guest = message.status==='Guest';
        action(guest?'Restore status':'Make Guest',{op:guest?'restore':'guest',target},
          guest ? 'Restore the current clan status for '+who+'? Approved players regain access to @Meeting-corridor.'
            : 'Make '+who+' a Guest? They can chat in @general only. Their application stays on file.');
        action(muted?'Unmute':'Mute',{op:muted?'unmute':'mute',target},
          muted ? '' : 'Mute '+who+' in both rooms until you unmute them?');
      }
      if (message.hasImage && message.text!=='[Image]') {
        action('Remove image',{op:'delete_image',seq:message.seq},
          'Permanently remove the image from '+who+'’s post and keep the caption?',true);
      }
      action(message.hasImage && message.text==='[Image]' ? 'Delete image' : 'Delete message',{op:'delete',seq:message.seq},
        'Permanently delete this message from '+who+(message.hasImage?' and its image':'')+' for everyone?',true);
      if (moderate) {
        for (const label of ['Reject','Ban']) {
          action(label,{op:label.toLowerCase(),target},
            label+' '+who+' ('+target+')? This blocks Door and hides their messages in both topics.',true);
        }
      }
      options.ontoggle = () => {
        if (!options.open) return;
        const bounds = feed.getBoundingClientRect();
        const origin = options.getBoundingClientRect().top;
        menu.style.maxHeight = Math.max(60,bounds.height-12)+'px';
        menu.style.top = Math.max(bounds.top+6-origin,Math.min(0,bounds.bottom-6-origin-menu.offsetHeight))+'px';
      };
      options.append(toggle,menu);
      article.append(options);
    }
    return article;
  }

  function nearBottom() {
    return feed.scrollHeight-feed.scrollTop-feed.clientHeight<75;
  }
  function jump() {
    feed.scrollTop = feed.scrollHeight;
    find('#latest').hidden = true;
  }
  function renderFeed(follow) {
    if (!historyData) return;
    const query = search.value.trim().toLowerCase();
    const messages = historyData.messages.filter(message=>
      !query || message.text.toLowerCase().includes(query) || message.username.toLowerCase().includes(query)
      || profiles.get(message.profileId)?.displayName?.toLowerCase().includes(query));
    const content = document.createDocumentFragment();
    if (!query && messages.length && messages.length<60) {
      content.append(element('h2','Welcome to '+find('#door-title').textContent+'!','welcome'));
    }
    let day,last;
    for (const message of messages) {
      const date = calendar.format(new Date(message.sent));
      if (date!==day) {
        content.append(element('div',date,'date'));
        day = date;
        last = null;
      }
      const continued = !query && message.speaker && message.speaker===last?.speaker
        && Date.parse(message.sent)-Date.parse(last.sent)<300000;
      content.append(post(message,continued));
      last = message;
    }
    const previous = feed.scrollTop;
    feed.replaceChildren(content);
    if (messages.length) empty();
    else if (query) empty('No matches','Try another name or message.');
    else empty('Welcome to '+find('#door-title').textContent,'Send the first message here.');
    if (follow) jump();
    else {
      feed.scrollTop = previous;
      find('#latest').hidden = nearBottom();
    }
  }

  function render(data,sent) {
    for (const user of [data,...data.messages,...(data.participants || [])]) {
      user.specialRole = data.specialRoles?.[user.speaker];
    }
    showPresence(data.online);
    reactions.sync(data);
    const available = new Set(data.messages.filter(m=>m.hasImage).map(m=>String(m.seq)));
    for (const id of photos.keys()) if (!available.has(id)) {
      photos.delete(id);
      if (viewer.open) viewer.close();
    }
    for (const [id,photo] of Object.entries(data.images || {})) {
      if (available.has(id) && typeof photo==='string' && /^data:image\/(jpeg|gif);base64,/.test(photo)) photos.set(id,photo);
    }
    // Keep only the current channel's visible profile versions in memory.
    const visible = new Set([data.profileId,...data.messages.map(m=>m.profileId),...(data.participants || []).map(p=>p.profileId)]);
    for (const id of profiles.keys()) if (!visible.has(id)) profiles.delete(id);
    for (const [id,values] of Object.entries({...data.participantProfiles,...data.profiles})) {
      if (visible.has(id)) profiles.set(id,values);
    }
    if (player?.specialRole?.label!==data.specialRole?.label || player?.specialRole?.icon!==data.specialRole?.icon ||
        player?.isOwner!==data.isOwner || player?.isCoOwner!==data.isCoOwner || player?.username!==data.username || player.status!==data.status || player.profileId!==data.profileId || !historyData) {
      profile.replaceChildren(avatar(data.username,profiles.get(data.profileId)?.avatar,data.speaker),identity(data));
      profile.title = '@'+data.username+' · Edit Door profile';
      profile.hidden = false;
    }
    player = {specialRole:data.specialRole,isOwner:data.isOwner,isCoOwner:data.isCoOwner,muted:data.muted,username:data.username,status:data.status,profileId:data.profileId,speaker:data.speaker};
    if (data.voiceEnabled===true && (canMeet(player) || player.specialRole?.voiceFromGeneral===true)) {
      voice?.access(player,topic,token,data.participants,profiles);
    }
    else if (voiceActive) voice?.reset();
    voiceActive=data.voiceEnabled===true;
    if (!canMeet(player)) {
      drafts.delete('meeting-corridor');
      attachments.delete('meeting-corridor');
    }
    const mediaBlocked = textOnly();
    if (find('#add-image').hidden!==mediaBlocked) {
      fileInput.disabled = mediaBlocked;
      for (const id of ['#add-image','#gif-toggle']) {
        find(id).hidden = find(id).disabled = mediaBlocked;
      }
      if (mediaBlocked) {
        gifs.close();
        attachments.clear();
        showAttachment();
      }
      updateInput();
    }
    if (topic!=='rules' && controls.hidden && !data.muted) {
      controls.hidden = false;
      input.value = drafts.get(topic) || '';
      updateInput();
    }
    if (data.muted && !controls.hidden) {
      drafts.set(topic,input.value);
      gifs.close();
      setPicker(false);
      controls.hidden = true;
    }
    find('#mute-notice').hidden = topic==='rules' || !data.muted;
    const next = JSON.stringify([player,data.moderator,data.mutedPlayers,data.messages,data.participants,photos.size]);
    const follow = sent || !historyData || nearBottom();
    historyData = data;
    if (sent) setSearch(false);
    if (next!==snapshot) {
      snapshot = next;
      renderParticipants();
      panels();
      if (topic!=='rules') renderFeed(follow);
    }
  }

  async function update(payload={op:'read'}) {
    if (payload.op==='send' && textOnly() && (payload.image || containsLink(payload.text))) {
      imageNotice(textOnlyNotice);
      return;
    }
    if (topic==='rules' && ['send','react','delete','delete_image'].includes(payload.op)) return;
    if (request) {
      if (payload.op==='read' || !request.poll) return;
      request.abort();
    }
    clearTimeout(timer);
    const sentAttachment = attachments.get(topic);
    const task = request = new AbortController();
    task.poll = payload.op==='read';
    if (!task.poll) {
      setAccess();
      updateInput();
    }
    if (payload.image) imageNotice('Uploading image…');
    const timeout = setTimeout(()=>task.abort(),payload.image ? 35000 : 12000);
    try {
      const user = await session('get');
      if (task!==request) return;
      if (!user?.token || user.expires<=Date.now() || (token && token!==user.token)) {
        reset();
        if (user?.token && user.expires>Date.now()) return update();
        empty('Sign in to Door','Use your Prestige account to read and send messages.',true);
        return;
      }
      token = user.token;
      // Rules are static. Keep session and participant checks on the public room.
      const body = {...payload,topic:topic==='rules' ? 'general' : topic};
      if (photos.size && (task.poll || payload.op==='react')) body.knownImages = [...photos.keys()];
      if (profiles.size) {
        const known=[...profiles.keys()].slice(0,61);
        body.knownProfiles=known.filter(id=>'bio' in profiles.get(id));
        if (task.poll && known.length>body.knownProfiles.length)
          body.knownAvatars=known.filter(id=>!('bio' in profiles.get(id)));
      }
      const response = await fetch(accountApi+'/door',{
        method:'POST',headers:{...accountHeaders(token,user.id),'Content-Type':'application/json'},
        body:JSON.stringify(body),signal:task.signal
      });
      if (task!==request) return;
      if ([401,403].includes(response.status)) {
        const reason = await response.json().catch(()=>null);
        if (task!==request) return;
        if (reason?.code==='waiting_text_only') {
          imageNotice(textOnlyNotice);
          return;
        }
        if (reason?.code==='not_author') {
          note.textContent = 'You can only delete your own messages.';
          return;
        }
        if (response.status===403 && reason?.code==='approval_required' && topic==='meeting-corridor') {
          voice?.reset();
          request = null;
          player = null;
          drafts.delete(topic);
          attachments.delete(topic);
          profile.hidden = true;
          select('general');
          return update();
        }
        reset();
        if (response.status===401) empty('Your session ended','Sign in again to enter Door.',true);
        else {
          empty('Door is closed');
          note.textContent = 'This account cannot access Door.';
        }
        return;
      }
      if (response.status===409 && payload.op==='react') {
        const reason = await response.json();
        if (task!==request) return;
        note.textContent = reason.code==='reaction_limit' ? 'This message already has 20 different reactions.' : 'You’re muted in Door.';
        return;
      }
      if (response.status===409 && payload.op==='send') {
        request = null;
        showAttachment();
        return update();
      }
      if (response.status===404 && ['react','delete','delete_image','mute','unmute','guest','restore'].includes(payload.op)) {
        note.textContent = 'That post or player is no longer available.';
        return;
      }
      if (payload.image && !response.ok && response.status!==429) {
        imageNotice([400,413].includes(response.status) ? 'Invalid or oversized image. Choose another file.' :
          'Image not sent. Try again later.');
        return;
      }
      if (payload.op==='profile' && !response.ok) {
        if (response.status===429) {
          const details = await response.json();
          return {error:'Wait '+(details?.retryAfter || 10)+'s before saving again.'};
        }
        return {error:response.status===400 ? 'Check your picture and profile text.' : 'Could not save your profile. Try again.'};
      }
      if (response.status===429) {
        const details = await response.json().catch(()=>null);
        if (task!==request) return;
        if (payload.image) showAttachment();
        pauseSending(details?.retryAfter || 1);
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (task!==request) return;
      if (data.topic!==body.topic || (topic==='meeting-corridor' && data.status!=='Approved')) throw Error();
      render(data,payload.op==='send');
      if (topic!=='rules') alerts.receive(data,user.id);
      if (payload.op==='send') {
        if (data.retryAfter>0) pauseSending(data.retryAfter);
        if (draftText()===payload.text) input.value = '';
        if (attachments.get(topic)===sentAttachment) attachments.delete(topic);
        showAttachment();
        drafts.delete(topic);
      }
      connection('Connected');
      note.textContent = payload.op==='set_voice'
        ? (data.voiceEnabled ? 'Voice chat is on.' : 'Voice chat is off.') : '';
      if (payload.op==='profile') return {saved:true};
    } catch {
      if (task===request) {
        if (payload.image) imageNotice('Could not confirm the upload. Check chat before retrying.');
        connection('Reconnecting');
        if (!historyData) empty('Reconnecting…');
        note.textContent = task.poll ? 'Can’t reach Door. Retrying…' : 'Couldn’t confirm that action. Check the chat before trying again.';
      }
    } finally {
      clearTimeout(timeout);
      if (task===request) {
        request = null;
        setAccess();
        if (!task.poll) updateInput();
        scheduleRead();
      }
    }
  }

  if (voice) find('#voice-room').onclick = () => {
    changeTopic(player?.specialRole?.voiceFromGeneral ? 'general' : 'meeting-corridor');
    if (!find('#voice-panel').hidden) find('#voice-panel button:not([hidden])')?.focus();
  };
  profile.onclick = () => {
    if (player && historyData) editor.open(player,profiles.get(player.profileId),true);
  };
  find('#remove-gif').onclick = () => {
    attachments.delete(topic);
    showAttachment();
    updateInput();
    input.focus();
  };
  channelsButton.onclick = () => setChannels(find('#topics').hidden);
  find('#current-server').onclick = () => {
    setChannels(true);
    find('[data-topic][aria-current="true"]').focus();
  };
  find('#sidebar-toggle').onclick = () => {
    showNav = true;
    panels();
    find('#close-sidebar').focus();
  };
  peopleButton.onclick = () => {
    const follow = nearBottom();
    showPeople = participants.hidden;
    panels();
    if (overlay?.matches && showPeople) find('#close-participants').focus();
    if (follow) jump();
  };
  find('#close-participants').onclick = find('#close-sidebar').onclick = find('#shade').onclick = closeDrawer;
  for (const media of [mobile,overlay]) media?.addEventListener('change',resizePanels);
  panels();
  rules.onclick = () => changeTopic('rules');
  general.onclick = () => changeTopic('general');
  meeting.onclick = () => changeTopic('meeting-corridor');
  find('#latest').onclick = jump;
  feed.onscroll = () => { find('#latest').hidden = nearBottom(); };
  searchButton.onclick = () => setSearch(find('#search-box').hidden);
  find('#close-search').onclick = () => { setSearch(false); searchButton.focus(); };
  search.oninput = () => renderFeed(true);
  emoji.onclick = () => setPicker(picker.hidden);
  for (const face of ['😀','😂','😭','😎','🤔','👀','💀','🔥','💜','👍','👋','🙌','🎉','✨','🎮','🚪']) {
    const option = element('button',face);
    option.onclick = () => {
      if (input.value.length+face.length-(input.selectionEnd-input.selectionStart)<=input.maxLength) {
        input.setRangeText(face,input.selectionStart,input.selectionEnd,'end');
        updateInput();
      }
      setPicker(false);
      input.focus();
    };
    picker.append(option);
  }
  document.addEventListener('click',event=>{
    if (!event.target.closest('#emoji,#emoji-list')) setPicker(false);
    for (const menu of feed.querySelectorAll('details[open]')) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });
  document.addEventListener('keydown',event=>{
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        event.key==='Delete' && historyData?.isOwner && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      if (event.repeat || (request && !request.poll)) return;
      note.textContent='Updating voice chat…';
      update({op:'set_voice',enabled:!voiceActive});
      return;
    }
    if (event.key!=='Escape') return;
    if (!find('#shade').hidden) closeDrawer();
    else if (!picker.hidden) setPicker(false);
    else if (!find('#search-box').hidden) setSearch(false);
    for (const menu of feed.querySelectorAll('details[open]')) menu.open = false;
  });
  input.oninput = updateInput;
  input.onkeydown = event => {
    if (event.key==='Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!send.disabled) form.requestSubmit();
    }
  };
  form.onsubmit = event => {
    event.preventDefault();
    const text = draftText();
    const attachment = attachments.get(topic);
    const image = attachment?.upload ? attachment.preview : undefined;
    if (!preparing && !controls.hidden && Date.now()>=pauseUntil && (text || image) && text.length<=input.maxLength) {
      update({op:'send',text,image});
      input.focus();
    }
  };
  window.addEventListener('focus',()=>update());
  window.addEventListener('offline',()=>showPresence([]));
  window.addEventListener('online',()=>update());
  window.addEventListener('pagehide',event=>{ if (!event.persisted) reset(); });
  window.addEventListener('pageshow',event=>{ if (event.persisted) update(); });
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) scheduleRead();
    else update();
  });
  if (typeof BroadcastChannel==='function') {
    const changes = new BroadcastChannel('prestige.login');
    changes.onmessage = () => { reset(); update(); };
  }
  update();
})();
