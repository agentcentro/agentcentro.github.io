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
    // Account already checks the session every 30 seconds and on window focus.
    if (active?.token === user.token) return active.refresh();
    const token = user.token;
    const view = active = {token,refresh:()=>request('list',null,true)};
    let pending, snapshot, roles;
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

    function roleEditor(member) {
      const editor = element('details');
      const current = roles.find(role=>role.name===member.specialRole);
      const icons = {heart:'♥',star:'★',crown:'♛',diamond:'◆'};
      const describe = role=>icons[role.icon]+' '+role.label;
      editor.append(element('summary',current ? 'Special role · '+describe(current) : 'Special role'));
      const form = element('form');
      const select = element('select');
      select.setAttribute('aria-label','Special role for @'+member.username);
      function option(parent,value,text) {
        const choice = element('option',text);
        choice.value = value;
        parent.append(choice);
      }
      option(select,'','No special role');
      for (const role of roles) option(select,role.name,describe(role)+' ('+role.name+')');
      option(select,'+','Create a new role…');
      select.value = current?.name || '';
      const fields = element('fieldset');
      const name = element('input');
      name.placeholder = 'Role key, e.g. hanah';
      name.setAttribute('aria-label','Role key');
      name.pattern = '[a-z][a-z0-9_\\x2d]{0,23}';
      name.title = 'Start with a lowercase letter. Use lowercase letters, numbers, underscores or hyphens.';
      name.maxLength = 24;
      const label = element('input');
      label.placeholder = 'Visible label, e.g. Mother';
      label.setAttribute('aria-label','Visible label');
      label.maxLength = 20;
      name.required = label.required = true;
      const icon = element('select');
      icon.setAttribute('aria-label','Tag icon');
      for (const [key,symbol] of Object.entries(icons)) option(icon,key,symbol+' '+key);
      fields.append(name,label,icon);
      const save = element('button','Save role');
      save.type = 'submit';
      select.onchange = () => {
        fields.hidden = fields.disabled = select.value!=='+';
        save.textContent = fields.hidden ? 'Save role' : 'Create and assign';
      };
      select.onchange();
      form.onsubmit = event=>{
        event.preventDefault();
        const role = select.value==='+' ? {name:name.value,label:label.value.trim(),icon:icon.value}
          : select.value ? {name:select.value} : null;
        return request('role',member,false,role);
      };
      form.append(select,fields,save);
      editor.append(form);
      return editor;
    }

    function row(member) {
      const item = element('li');
      const player = element('div');
      const badge = element('span',member.status);
      badge.dataset.status = member.status;
      player.append(element('strong','@'+member.username),badge,element('code',member.id));
      const controls = element('div');
      const guest = member.status==='Guest';
      const role = guest ? 'restore' : 'guest';
      const change = button(guest ? 'Restore status' : 'Make Guest',()=>request(role,member));
      change.dataset.op = role;
      change.setAttribute('aria-label',change.textContent+' · @'+member.username);
      controls.append(change);
      for (const op of ['remove','ban']) {
        const label = op==='ban' ? 'Ban' : 'Remove';
        const action = button(label,()=>request(op,member));
        action.setAttribute('aria-label',label+' @'+member.username+' from the clan');
        action.dataset.op = op;
        controls.append(action);
      }
      item.append(player,controls);
      if (roles) item.append(roleEditor(member));
      return item;
    }

    async function request(op,member,background=false,role) {
      if (active!==view || (pending && (background || !pending.background))) return;
      if (op==='guest' || op==='restore') {
        const who = '@'+member.username+' ('+member.id+')';
        if (!confirm(op==='guest' ? 'Make '+who+' a Guest? They can chat in @general only. Their application stays on file.'
          : 'Restore the current clan status for '+who+'? Approved players regain access to @Meeting-corridor.')) return;
      } else if (member && op!=='role') {
        const action = op==='ban' ? 'Ban' : 'Remove';
        const effect = op==='ban'
          ? 'They will lose access to the clan and Door. This username cannot reapply.'
          : 'They will lose access to the clan and Door. They can reapply with a new ID.';
        if (!confirm(action+' @'+member.username+' ('+member.id+') from the clan?\n\n'+effect)) return;
      }
      // An explicit action takes priority over an older background response.
      const task = pending = {background};
      const current = () => active===view && pending===task;
      if (!background) {
        for (const action of panel.querySelectorAll('button')) action.disabled = true;
        notice.textContent = member ? 'Updating clan…' : 'Loading players…';
      }
      try {
        const response = await fetch(accountApi+'/clan',{
          method:'POST',
          headers:{...accountHeaders(token,owner),'Content-Type':'application/json'},
          body:JSON.stringify({op,target:member?.id,role}),
          signal:AbortSignal.timeout(12000)
        });
        if (!current()) return;
        if (response.status===401 || response.status===403) {
          window.showClanAdmin(null);
          return;
        }
        if (op==='role' && !response.ok) {
          notice.textContent = response.status===409 ? 'That key already exists. Select the saved role or use a different key.'
            : 'Could not save the role. Check the label and refresh the roster.';
          return;
        }
        if (!response.ok) throw Error();
        const {members,roles:catalog} = await response.json();
        if (!current()) return;
        const players = members.filter(player=>player.id!==owner);
        roles = catalog;
        const next = JSON.stringify([players,roles]);
        if (snapshot!==next) {
          list.replaceChildren(...players.map(row));
          snapshot = next;
        }
        notice.textContent = op==='role' ? 'Updated the player tag for @'+member.username+'.'
          : op==='guest' ? '@'+member.username+' is now a Guest.'
          : op==='restore' ? 'Restored the clan status for @'+member.username+'.' : member
          ? '@'+member.username+(op==='ban' ? ' was banned from the clan.' : ' was removed from the clan.')
          : '';
        if (!players.length) notice.textContent += ' No other players to manage.';
      } catch {
        if (!current()) return;
        if (background && snapshot) {
          notice.textContent = 'Could not refresh. Showing the last known player list.';
          return;
        }
        snapshot = undefined;
        list.replaceChildren();
        notice.textContent = member ? 'Could not confirm the change. Refresh to check the roster.' : 'Could not load players. Try refreshing.';
      } finally {
        if (current()) {
          pending = null;
          if (!background) {
            for (const action of panel.querySelectorAll('button')) action.disabled = false;
          }
        }
      }
    }

    return request('list');
  };
  window.addEventListener('pagehide',()=>window.showClanAdmin(null));
})();
