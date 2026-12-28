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
  const general = find('[data-topic="general"]');
  const meeting = find('[data-topic="meeting-corridor"]');
  const drafts = new Map();
  const owner = '3EPE-A88B-HUHY-2JP2';
  const clock = new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
  const calendar = new Intl.DateTimeFormat(undefined,{month:'long',day:'numeric',year:'numeric'});
  let topic = 'general';
  let token, request, timer, snapshot, player, historyData;

  function element(tag,text,className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function connection(state) {
    find('#connection').textContent = state;
    find('#connection').dataset.live = String(state==='Connected');
  }

  function empty(title,description='',login=false) {
    find('#empty').hidden = !title;
    find('#empty-title').textContent = title || '';
    find('#empty-text').textContent = description;
    find('#door-login').hidden = !login;
  }

  function updateInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(144,input.scrollHeight)+'px';
    const remaining = input.maxLength-input.value.length;
    find('#counter').hidden = remaining>50;
    find('#counter').textContent = remaining;
    send.disabled = !input.value.trim() || remaining<0 || Boolean(request && !request.poll);
  }

  function setPicker(open) {
    picker.hidden = !open;
    emoji.setAttribute('aria-expanded',String(open));
  }

  function setSearch(open) {
    find('#search-box').hidden = !open;
    searchButton.setAttribute('aria-expanded',String(open));
    if (open) search.focus();
    else {
      search.value = '';
      if (historyData) renderFeed(true);
    }
  }

  function setAccess() {
    const busy = request && !request.poll;
    general.disabled = !player || busy;
    meeting.disabled = player?.status!=='Approved' || busy;
    searchButton.disabled = !historyData;
    meeting.title = player?.status==='Approved' ? 'Private clan chat' : 'Approved members only';
  }

  function select(next) {
    topic = next;
    const privateRoom = topic==='meeting-corridor';
    const label = privateRoom ? '@Meeting-corridor' : '@general';
    for (const button of [general,meeting]) {
      button.setAttribute('aria-current',String(button.dataset.topic===topic));
    }
    find('#door-title').textContent = label;
    document.title = label+' · Door | Prestige';
    find('#door-description').textContent = privateRoom ? 'Approved members only' : 'Open to all signed-in players';
    input.placeholder = 'Message '+label;
    input.setAttribute('aria-label',input.placeholder);
    input.value = '';
    snapshot = historyData = null;
    setSearch(false);
    setPicker(false);
    feed.replaceChildren();
    controls.hidden = find('#latest').hidden = true;
    note.textContent = '';
    empty('Opening '+label+'…');
    setAccess();
  }

  function reset() {
    clearTimeout(timer);
    request?.abort();
    request = token = player = null;
    drafts.clear();
    profile.replaceChildren();
    profile.hidden = true;
    select('general');
    connection('Offline');
  }

  function changeTopic(next) {
    if (next===topic || !player || (request && !request.poll)) return;
    if (next==='meeting-corridor' && player.status!=='Approved') return;
    if (!controls.hidden) drafts.set(topic,input.value);
    request?.abort();
    request = null;
    select(next);
    update();
  }

  function avatar(name) {
    const icon = element('b',name.charAt(0).toUpperCase(),'avatar');
    icon.setAttribute('aria-hidden','true');
    let color = 0;
    for (const char of name) color = (color*31 + char.charCodeAt(0)) % 360;
    icon.style.setProperty('--hue',color);
    return icon;
  }

  function identity(user) {
    const row = element('div',null,'identity');
    row.append(element('strong',user.username),element('span',user.status,'badge '+user.status));
    return row;
  }

  function post(message) {
    const article = element('article');
    const body = element('div',null,'post');
    const row = identity(message);
    const sent = new Date(message.sent);
    const time = element('time',clock.format(sent));
    time.dateTime = message.sent;
    time.title = sent.toLocaleString();
    row.append(time);
    body.append(row,element('p',message.text));
    article.append(avatar(message.username),body);
    if (historyData.moderator && message.id && message.id!==owner) {
      const options = element('details');
      const toggle = element('summary','•••');
      toggle.setAttribute('aria-label','Moderate '+message.username);
      const menu = element('div');
      for (const label of ['Reject','Ban']) {
        const button = element('button',label);
        button.onclick = () => {
          options.open = false;
          if (confirm(label+' @'+message.username+' ('+message.id+')? This blocks Door and hides their messages in both topics.')) {
            update({op:label.toLowerCase(),target:message.id});
          }
        };
        menu.append(button);
      }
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
      !query || message.text.toLowerCase().includes(query) || message.username.toLowerCase().includes(query));
    const content = document.createDocumentFragment();
    let day;
    for (const message of messages) {
      const date = calendar.format(new Date(message.sent));
      if (date!==day) {
        content.append(element('div',date,'date'));
        day = date;
      }
      content.append(post(message));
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
    if (player?.username!==data.username || player.status!==data.status) {
      profile.replaceChildren(avatar(data.username),identity(data));
      profile.title = data.username+' · '+data.status+' · My account';
      profile.hidden = false;
    }
    player = {username:data.username,status:data.status};
    if (player.status!=='Approved') drafts.delete('meeting-corridor');
    if (controls.hidden) {
      controls.hidden = false;
      input.value = drafts.get(topic) || '';
      updateInput();
    }
    const next = JSON.stringify([data.moderator,data.messages]);
    const follow = sent || !historyData || nearBottom();
    historyData = data;
    if (sent) setSearch(false);
    if (next!==snapshot) {
      snapshot = next;
      renderFeed(follow);
    }
  }

  async function update(payload={op:'read'}) {
    if (request) {
      if (payload.op==='read' || !request.poll) return;
      request.abort();
    }
    clearTimeout(timer);
    const task = request = new AbortController();
    task.poll = payload.op==='read';
    if (!task.poll) {
      setAccess();
      updateInput();
    }
    const timeout = setTimeout(()=>task.abort(),12000);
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
      const response = await fetch(accountApi+'/door',{
        method:'POST',headers:{...accountHeaders(token,user.id),'Content-Type':'application/json'},
        body:JSON.stringify({...payload,topic}),signal:task.signal
      });
      if (task!==request) return;
      if ([401,403].includes(response.status)) {
        const reason = await response.json().catch(()=>null);
        if (task!==request) return;
        if (response.status===403 && reason?.code==='approval_required' && topic==='meeting-corridor') {
          request = null;
          player = null;
          drafts.delete(topic);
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
      if (response.status===429) {
        note.textContent = 'Wait two seconds between messages.';
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (task!==request) return;
      if (data.topic!==topic || (topic==='meeting-corridor' && data.status!=='Approved')) throw Error();
      render(data,payload.op==='send');
      if (payload.op==='send') {
        if (input.value===payload.text) input.value = '';
        drafts.delete(topic);
      }
      connection('Connected');
      note.textContent = '';
    } catch {
      if (task===request) {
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
        if (!document.hidden) timer = setTimeout(()=>update(),3500);
      }
    }
  }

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
    if (event.key!=='Escape') return;
    if (!picker.hidden) setPicker(false);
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
    if (!controls.hidden && input.value.trim() && input.value.length<=input.maxLength) {
      update({op:'send',text:input.value});
      input.focus();
    }
  };
  window.addEventListener('focus',()=>update());
  window.addEventListener('pagehide',reset);
  window.addEventListener('pageshow',event=>{ if (event.persisted) update(); });
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) clearTimeout(timer);
    else update();
  });
  if (typeof BroadcastChannel==='function') {
    const changes = new BroadcastChannel('prestige.login');
    changes.onmessage = () => { reset(); update(); };
  }
  update();
})();
