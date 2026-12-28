(() => {
  const owner = '3EPE-A88B-HUHY-2JP2';
  const panel = document.querySelector('#clan-admin');
  let active;

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  function button(text, onClick) {
    const node = element('button',text);
    node.type = 'button';
    node.onclick = onClick;
    return node;
  }

  window.showClanAdmin = function (user) {
    if (!panel) return;
    if (user?.id !== owner || !user.token) {
      active = null;
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }
    if (active === user.token) return;
    const token = active = user.token;
    let busy = false;
    const heading = element('header');
    const title = element('h2','Manage clan');
    title.id = 'clan-admin-title';
    const refresh = button('Refresh',()=>request('list'));
    refresh.setAttribute('aria-label','Refresh clan members');
    heading.append(title,refresh);
    const notice = element('p');
    notice.setAttribute('role','status');
    const list = element('ul');
    panel.setAttribute('aria-labelledby',title.id);
    panel.replaceChildren(heading,notice,list);
    panel.hidden = false;

    function row(member) {
      const item = element('li');
      const player = element('div');
      const badge = element('span',member.status);
      badge.dataset.status = member.status;
      player.append(element('strong','@'+member.username),badge,element('code',member.id));
      const controls = element('div');
      for (const op of ['remove','ban']) {
        const label = op==='ban' ? 'Ban' : 'Remove';
        const action = button(label,()=>request(op,member));
        action.setAttribute('aria-label',label+' @'+member.username+' from the clan');
        action.dataset.op = op;
        controls.append(action);
      }
      item.append(player,controls);
      return item;
    }

    async function request(op,member) {
      if (busy || active!==token) return;
      if (member) {
        const action = op==='ban' ? 'Ban' : 'Remove';
        const effect = op==='ban'
          ? 'They will lose access to the clan and Door. This username cannot reapply.'
          : 'They will lose access to the clan and Door. They can reapply with a new ID.';
        if (!confirm(action+' @'+member.username+' ('+member.id+') from the clan?\n\n'+effect)) return;
      }
      busy = true;
      for (const action of panel.querySelectorAll('button')) action.disabled = true;
      notice.textContent = member ? 'Updating clan…' : 'Loading players…';
      try {
        const response = await fetch(accountApi+'/clan',{
          method:'POST',
          headers:{...accountHeaders(token,owner),'Content-Type':'application/json'},
          body:JSON.stringify({op,target:member?.id}),
          signal:AbortSignal.timeout(12000)
        });
        if (active!==token) return;
        if (response.status===401 || response.status===403) {
          window.showClanAdmin(null);
          return;
        }
        if (!response.ok) throw Error();
        const {members} = await response.json();
        if (active!==token) return;
        const players = members.filter(player=>player.id!==owner);
        list.replaceChildren(...players.map(row));
        notice.textContent = member
          ? '@'+member.username+(op==='ban' ? ' was banned from the clan.' : ' was removed from the clan.')
          : '';
        if (!players.length) notice.textContent += ' No other players to manage.';
      } catch {
        list.replaceChildren();
        notice.textContent = member ? 'Could not confirm the change. Refresh to check the roster.' : 'Could not load players. Try refreshing.';
      } finally {
        busy = false;
        refresh.disabled = false;
      }
    }

    return request('list');
  };
  window.addEventListener('pagehide',()=>window.showClanAdmin(null));
})();
