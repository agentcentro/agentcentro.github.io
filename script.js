// Page wording lives in content.js. Keep icons and layout in index.html.
function applyPageText() {
  const lookup = key => key.split('.').reduce((value, part) => value?.[part], window.PRESTIGE_TEXT);
  document.querySelectorAll('[data-copy], [data-copy-content]').forEach(element => {
    const key = element.dataset.copy ?? element.dataset.copyContent;
    const value = lookup(key);
    // Leave the HTML fallback intact if a field is missing or accidentally invalid.
    if (typeof value !== 'string') {
      console.warn(`Missing website text: ${key}`);
      return;
    }
    if (element.hasAttribute('data-copy-content')) {
      element.setAttribute('content', value);
      return;
    }
    const fragment = document.createDocumentFragment();
    value.split('\n').forEach((line, index) => {
      if (index) fragment.append(document.createElement('br'));
      fragment.append(document.createTextNode(line));
    });
    element.replaceChildren(fragment);
  });
}
applyPageText();

// Lightweight canvas orb: no library or model download required.
const orbCanvas = document.querySelector('#purple-orb');
if (orbCanvas) {
  const orbScene = orbCanvas.closest('[data-orb-scene]');
  const context = orbCanvas.getContext('2d');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const points = [];
  const latitudes = 13;
  const longitudes = 28;
  let width = 0;
  let height = 0;
  let rotationY = -0.35;
  let rotationX = -0.14;
  let velocityY = 0.004;
  let velocityX = 0;
  let dragging = false;
  let previousPointer = null;

  for (let latitude = 1; latitude < latitudes; latitude += 1) {
    const phi = Math.PI * latitude / latitudes - Math.PI / 2;
    for (let longitude = 0; longitude < longitudes; longitude += 1) {
      const theta = Math.PI * 2 * longitude / longitudes;
      points.push({ x: Math.cos(phi) * Math.cos(theta), y: Math.sin(phi), z: Math.cos(phi) * Math.sin(theta) });
    }
  }

  function resizeOrb() {
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const bounds = orbCanvas.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    orbCanvas.width = Math.round(width * scale);
    orbCanvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
  }

  function rotate(point) {
    const cy = Math.cos(rotationY), sy = Math.sin(rotationY);
    const cx = Math.cos(rotationX), sx = Math.sin(rotationX);
    const x = point.x * cy - point.z * sy;
    const z = point.x * sy + point.z * cy;
    return { x, y: point.y * cx - z * sx, z: point.y * sx + z * cx };
  }

  function drawOrb() {
    context.clearRect(0, 0, width, height);
    const centerX = width / 2;
    const centerY = height * 0.42;
    const radius = Math.min(width * 0.22, height * 0.39);
    const projected = points.map(point => {
      const rotated = rotate(point);
      return { x: centerX + rotated.x * radius, y: centerY + rotated.y * radius, z: rotated.z };
    });

    context.save();
    context.globalCompositeOperation = 'lighter';
    const glow = context.createRadialGradient(centerX, centerY, radius * .2, centerX, centerY, radius * 1.8);
    glow.addColorStop(0, '#d4a8ff22');
    glow.addColorStop(.45, '#a66cff18');
    glow.addColorStop(1, 'transparent');
    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);

    const drawLine = (from, to, alpha) => {
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.strokeStyle = `rgba(194, 136, 255, ${alpha})`;
      context.lineWidth = .65;
      context.stroke();
    };
    for (let latitude = 0; latitude < latitudes - 1; latitude += 1) {
      for (let longitude = 0; longitude < longitudes; longitude += 1) {
        const index = latitude * longitudes + longitude;
        const nextLongitude = latitude * longitudes + (longitude + 1) % longitudes;
        const nextLatitude = (latitude + 1) * longitudes + longitude;
        const front = Math.max(0, (projected[index].z + projected[nextLongitude].z + 2) / 4);
        drawLine(projected[index], projected[nextLongitude], .12 + front * .45);
        if (nextLatitude < projected.length) {
          const verticalFront = Math.max(0, (projected[index].z + projected[nextLatitude].z + 2) / 4);
          drawLine(projected[index], projected[nextLatitude], .12 + verticalFront * .45);
        }
      }
    }
    context.restore();

    // Beam and floating platform echo the reference image without needing an asset.
    context.save();
    context.globalCompositeOperation = 'lighter';
    const beam = context.createLinearGradient(0, centerY + radius * .4, 0, height - 30);
    beam.addColorStop(0, '#b77aff4d');
    beam.addColorStop(1, 'transparent');
    context.fillStyle = beam;
    context.beginPath();
    context.moveTo(centerX - radius * .22, centerY + radius * .5);
    context.lineTo(centerX + radius * .22, centerY + radius * .5);
    context.lineTo(centerX + radius * .58, height - 30);
    context.lineTo(centerX - radius * .58, height - 30);
    context.closePath();
    context.fill();
    context.strokeStyle = '#c38aff99';
    context.lineWidth = 1;
    context.beginPath();
    context.ellipse(centerX, height - 25, radius * 1.45, 17, 0, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = '#9c60ff55';
    context.beginPath();
    context.ellipse(centerX, height - 25, radius * 1.18, 10, 0, 0, Math.PI * 2);
    context.stroke();
    context.restore();

    if (!dragging && !reducedMotion) {
      rotationY += velocityY;
      rotationX += velocityX;
      velocityY *= .994;
      velocityX *= .994;
      if (Math.abs(velocityY) < .002) velocityY = .004;
      rotationX = Math.max(-.6, Math.min(.6, rotationX));
    }
    requestAnimationFrame(drawOrb);
  }

  orbScene.addEventListener('pointerdown', event => {
    dragging = true;
    previousPointer = { x: event.clientX, y: event.clientY };
    orbScene.setPointerCapture(event.pointerId);
  });
  orbScene.addEventListener('pointermove', event => {
    if (!dragging || !previousPointer) return;
    const dx = event.clientX - previousPointer.x;
    const dy = event.clientY - previousPointer.y;
    rotationY += dx * .012;
    rotationX = Math.max(-.6, Math.min(.6, rotationX + dy * .008));
    velocityY = dx * .0015;
    velocityX = dy * .001;
    previousPointer = { x: event.clientX, y: event.clientY };
  });
  const stopDragging = event => {
    dragging = false;
    previousPointer = null;
    if (event.pointerId !== undefined && orbScene.hasPointerCapture(event.pointerId)) orbScene.releasePointerCapture(event.pointerId);
  };
  orbScene.addEventListener('pointerup', stopDragging);
  orbScene.addEventListener('pointercancel', stopDragging);
  orbScene.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') rotationY -= .12;
    if (event.key === 'ArrowRight') rotationY += .12;
    if (event.key === 'ArrowUp') rotationX = Math.max(-.6, rotationX - .08);
    if (event.key === 'ArrowDown') rotationX = Math.min(.6, rotationX + .08);
  });
  orbScene.tabIndex = 0;
  orbScene.setAttribute('role', 'application');
  orbScene.setAttribute('aria-label', 'Drag the orb to rotate it, or use the arrow keys.');
  new ResizeObserver(resizeOrb).observe(orbScene);
  resizeOrb();
  requestAnimationFrame(drawOrb);
}

const navigationLinks = [...document.querySelectorAll('.site-nav a')];
const sections = [...document.querySelectorAll('main section[id]')];
function updateNavigation() {
  const activeSection = sections.filter(section => section.getBoundingClientRect().top <= 170).at(-1) || sections[0];
  navigationLinks.forEach(link => {
    const active = link.hash === `#${activeSection.id}`;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}
let framePending = false;
window.addEventListener('scroll', () => {
  if (framePending) return;
  framePending = true;
  requestAnimationFrame(() => { updateNavigation(); framePending = false; });
}, { passive: true });
window.addEventListener('resize', updateNavigation);
updateNavigation();

const siteMenu = document.querySelector('#site-menu');
const menuToggle = document.querySelector('.menu-toggle');
if (siteMenu && menuToggle) {
  const closeMenu = () => siteMenu.close();
  menuToggle.addEventListener('click', () => {
    siteMenu.showModal();
    document.body.classList.add('menu-open');
  });
  siteMenu.querySelector('.menu-close').addEventListener('click', closeMenu);
  siteMenu.querySelectorAll('a').forEach(link => link.addEventListener('click', closeMenu));
  siteMenu.addEventListener('close', () => document.body.classList.remove('menu-open'));
  siteMenu.addEventListener('click', event => {
    if (event.target !== siteMenu) return;
    const bounds = siteMenu.getBoundingClientRect();
    if (event.clientX > bounds.right || event.clientY > bounds.bottom) closeMenu();
  });
}
