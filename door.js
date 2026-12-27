(() => {
  const find = selector => document.querySelector(selector);
  const room = find('#door');
  const feed = find('#door-feed');
  const note = find('#door-note');
  const login = find('#door-login');
  const controls = find('#door-controls');
  const form = find('#door-compose');
  const input = form.querySelector('input');
  let token, request, timer, snapshot;

  function reset() {
    clearTimeout(timer);
    request?.abort();
    request = token = snapshot = null;
    feed.replaceChildren();
    input.value = note.textContent = '';
    controls.hidden = login.hidden = true;
  }

  function identity(player) {
    const row = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = player.username;
    const tag = document.createElement('span');
    tag.textContent = tag.className = player.status;
    row.append(name,tag);
    return row;
  }

  function render(data, sent) {
    controls.hidden = false;
    login.hidden = true;
    find('#door-user').replaceChildren(identity(data));
    const next = JSON.stringify(data.messages);
    if (snapshot === next) return;
    const follow = sent || !snapshot || feed.scrollHeight-feed.scrollTop-feed.clientHeight<60;
    snapshot = next;
    const posts = data.messages.map(message => {
      const post = document.createElement('article');
      const row = identity(message);
      const time = document.createElement('time');
      time.dateTime = message.sent;
      time.textContent = new Date(message.sent).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
      row.append(time);
      const body = document.createElement('p');
      body.textContent = message.text;
      post.append(row,body);
      if (data.moderator && message.id !== '3EPE-A88B-HUHY-2JP2') {
        for (const label of ['Reject','Ban']) {
          const button = document.createElement('button');
          button.textContent = label;
          button.onclick = () => {
            if (confirm(label+' '+message.username+' ('+message.id+')? This blocks reading and posting in Door and hides their messages.')) {
              update({op:label.toLowerCase(),target:message.id});
            }
          };
          post.append(button);
        }
      }
      return post;
    });
    feed.replaceChildren(...posts);
    if (follow) feed.scrollTop = feed.scrollHeight;
  }

  async function update(payload={op:'read'}) {
    if (!room.open) return;
    if (request) {
      if (payload.op==='read' || !request.poll) return;
      request.abort();
    }
    clearTimeout(timer);
    const task = request = new AbortController();
    task.poll = payload.op==='read';
    const timeout = setTimeout(()=>task.abort(),12000);
    try {
      const user = await session('get');
      if (task!==request) return;
      if (!user?.token || user.expires<=Date.now() || (token && token!==user.token)) {
        reset();
        if (user?.token && user.expires>Date.now()) return update();
        login.hidden = false;
        login.textContent = user?.key ? 'Connect my account ↗' : 'Sign in to Prestige ↗';
        note.textContent = user?.key ? 'Connect your saved application once to use Door.' :
          'Sign in or apply to chat. Waiting and approved players can enter.';
        return;
      }
      token = user.token;
      const response = await fetch(accountApi+'/door',{
        method:'POST',headers:{...accountHeaders(token,user.id),'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:task.signal
      });
      if (task!==request) return;
      if ([401,403].includes(response.status)) {
        reset();
        login.hidden = response.status===403;
        login.textContent = 'Sign in to Prestige ↗';
        note.textContent = login.hidden ? 'This account cannot access Door.' : 'Sign in again to enter Door.';
        return;
      }
      if (response.status===429) {
        note.textContent = 'Wait two seconds between messages.';
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (task!==request) return;
      render(data,payload.op==='send');
      if (payload.op==='send' && input.value===payload.text) input.value='';
      note.textContent = data.messages.length ? '' : 'The basement is quiet. Say hello.';
    } catch {
      if (task===request) {
        note.textContent = task.poll ? 'Can’t connect to Door. Retrying…' : 'Couldn’t confirm that action. Check the chat before trying again.';
      }
    } finally {
      clearTimeout(timeout);
      if (task===request) {
        request = null;
        if (!document.hidden) timer = setTimeout(()=>update(),3500);
      }
    }
  }

  find('#enter-door').onclick = () => {
    room.showModal();
    note.textContent = 'Connecting…';
    update();
  };
  if (window.location.hash === '#door') {
    find('#enter-door').click();
    history.replaceState(history.state,'',location.pathname+location.search);
  }
  find('#leave-door').onclick = () => room.close();
  room.onclose = reset;
  form.onsubmit = event => {
    event.preventDefault();
    if (input.value.trim()) update({op:'send',text:input.value});
  };
  window.addEventListener('focus',()=>update());
  window.addEventListener('pagehide',reset);
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) clearTimeout(timer);
    else update();
  });
  if (typeof BroadcastChannel==='function') {
    const changes = new BroadcastChannel('prestige.login');
    changes.onmessage = () => { reset(); update(); };
  }
})();
