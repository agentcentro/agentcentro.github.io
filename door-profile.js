// Only the small, square JPEG is uploaded. The source file stays on the device.
window.createDoorProfile = function (save, avatar) {
  const dialog = document.querySelector('#door-profile');
  const find = id => dialog.querySelector('#'+id);
  const form = find('profile-form');
  const display = find('profile-display');
  const bio = find('profile-bio');
  const file = find('profile-image');
  const picture = find('profile-picture');
  const notice = find('profile-notice');
  const remove = find('remove-avatar');
  let current, image, busy = false;

  function setBusy(value) {
    busy = value;
    for (const field of form.elements) field.disabled = value;
    remove.disabled = value || !image;
  }

  function close() {
    current = image = null;
    if (dialog.open) dialog.close();
    form.reset();
    find('profile-name').textContent = find('profile-username').textContent = '';
    find('profile-about').textContent = notice.textContent = '';
    picture.replaceChildren();
    setBusy(false);
  }

  function preview() {
    picture.replaceChildren(avatar(current.username,image,current.speaker));
    find('profile-name').textContent = display.value.trim() || current.username;
    remove.disabled = busy || !image;
  }

  function open(user,profile={},editing=false) {
    if (current) close();
    current = user;
    image = profile.avatar || null;
    display.value = profile.displayName || '';
    display.placeholder = user.username;
    bio.value = profile.bio || '';
    find('profile-title').textContent = editing ? 'Edit Door profile' : 'Door profile';
    find('profile-username').textContent = '@'+user.username+' · '+(user.specialRole?.label || (user.isOwner ? 'Owner' : user.isCoOwner ? 'Co-owner' : user.status));
    find('profile-fields').hidden = !editing;
    find('profile-about').hidden = editing || !bio.value;
    find('profile-about').textContent = bio.value;
    preview();
    dialog.showModal();
    if (editing) display.focus();
  }

  async function squarePicture(source) {
    if (!['image/png','image/jpeg','image/webp'].includes(source.type) || source.size>10*1024*1024) {
      throw Error('Choose a PNG, JPEG or WebP up to 10 MB.');
    }
    const url = URL.createObjectURL(source);
    try {
      const original = new Image();
      original.src = url;
      await original.decode();
      const w=original.naturalWidth, h=original.naturalHeight;
      const edge = Math.min(w,h);
      if (!edge || w*h>40000000) throw Error('Choose a smaller picture.');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      for (const size of [224,192,128]) {
        canvas.width = canvas.height = size;
        ctx.fillStyle = '#261847';
        ctx.fillRect(0,0,size,size);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(original,(w-edge)/2,(h-edge)/2,edge,edge,0,0,size,size);
        const jpeg = canvas.toDataURL('image/jpeg',.85);
        if (jpeg.startsWith('data:image/jpeg;base64,') && jpeg.length<=43711) return jpeg;
      }
      throw Error('Choose a smaller picture.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  find('choose-avatar').onclick = () => file.click();
  file.onchange = async () => {
    const source = file.files[0], user = current;
    if (!source || !user || busy) return;
    file.value = '';
    setBusy(true);
    notice.textContent = 'Preparing picture…';
    try {
      const jpeg = await squarePicture(source);
      if (user!==current) return;
      image = jpeg;
      preview();
      notice.textContent = '';
    } catch (error) {
      if (user===current) notice.textContent = error instanceof DOMException ? 'Could not open this picture.' : error.message;
    } finally {
      if (user===current) setBusy(false);
    }
  };
  remove.onclick = () => {
    image = null;
    notice.textContent = '';
    preview();
  };
  display.oninput = () => { find('profile-name').textContent = display.value.trim() || current.username; };
  find('cancel-profile').onclick = find('profile-close').onclick = close;
  dialog.oncancel = event => {
    event.preventDefault();
    if (!busy) close();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!current || busy || find('profile-fields').hidden) return;
    const user = current;
    const values = {displayName:display.value.trim(),bio:bio.value.trim(),avatar:image};
    setBusy(true);
    notice.textContent = 'Saving profile…';
    try {
      const result = await save(values);
      if (user!==current) return;
      if (result?.saved) close();
      else notice.textContent = result?.error || 'Could not confirm the change. Try again.';
    } finally {
      if (user===current) setBusy(false);
    }
  };
  return {open,close};
};
