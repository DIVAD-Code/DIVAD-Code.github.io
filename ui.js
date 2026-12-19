import { startAirflow } from './scene.js';

const themeRoot = document.documentElement;
const themeStorageKey = 'divad-code-theme';

function setPageTheme(theme) {
  themeRoot.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#0B0D10' : '#F4F3EF';
}

try {
  const savedTheme = localStorage.getItem(themeStorageKey);
  if (savedTheme === 'light' || savedTheme === 'dark') setPageTheme(savedTheme);
} catch {
  // The initial theme also works when browser storage is unavailable.
}

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const twoDigits = number => String(number).padStart(2, '0');
const formatPercent = progress => `${twoDigits(Math.round(progress * 100))}%`;


const hero = $('.hero');
const aim = { x: 0, y: 0 };
const view = { aim, scrollProgress: 0, studioBlend: Number(themeRoot.dataset.theme === 'light'), heroVisible: false };
const cursorCoordinate = $('#cursor-coordinate');
const viewportCoordinate = $('#viewport-coordinate');
const cameraPathCoordinate = $('#camera-path-coordinate');
const scrollCoordinate = $('#scroll-coordinate');
const attitudeCoordinate = $('#attitude-coordinate');
let scrollFrame = 0;
let airflow;

function paintFlightTelemetry(progress, yaw, pitch) {
  const angle = degrees => {
    const rounded = Math.round(degrees * 10) / 10;
    return `${rounded < 0 ? '\u2212' : '+'}${Math.abs(rounded).toFixed(1).padStart(4, '0')}\u00b0`;
  };
  const attitude = `YAW / PITCH ${angle(yaw)} / ${angle(pitch)}`;
  // Reduced motion holds the camera at the start of its path while the page scrolls.
  const cameraPath = `CAMERA PATH ${formatPercent(reducedMotion.matches ? 0 : progress)}`;
  if (attitudeCoordinate.textContent !== attitude) attitudeCoordinate.textContent = attitude;
  if (cameraPathCoordinate.textContent !== cameraPath) cameraPathCoordinate.textContent = cameraPath;
}

function updateScrollTelemetry() {
  scrollFrame = 0;
  const range = document.documentElement.scrollHeight - window.innerHeight;
  const scrollProgress = range > 0 ? Math.min(1, Math.max(0, window.scrollY / range)) : 0;
  view.scrollProgress = scrollProgress;
  const readout = `SCROLL ${formatPercent(scrollProgress)}`;
  if (scrollCoordinate.textContent !== readout) scrollCoordinate.textContent = readout;
  airflow?.fitFlightWindow();
}

function queueScrollTelemetry() {
  if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScrollTelemetry);
}

window.addEventListener('scroll', queueScrollTelemetry, { passive: true });
window.addEventListener('resize', () => {
  queueScrollTelemetry();
  airflow?.resizeAirflow();
});
queueScrollTelemetry();

new ResizeObserver(() => {
  viewportCoordinate.textContent = `VIEWPORT ${hero.clientWidth} \u00d7 ${hero.clientHeight} PX`;
}).observe(hero);

hero.addEventListener('pointermove', event => {
  const bounds = hero.getBoundingClientRect();
  const x = Math.round(Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)));
  const y = Math.round(Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)));
  aim.x = (x / bounds.width - .5) * 2;
  aim.y = (y / bounds.height - .5) * 2;
  cursorCoordinate.textContent = `X ${String(x).padStart(3, '0')} / Y ${String(y).padStart(3, '0')} PX`;
  airflow?.wakeAirflow();
  airflow?.moveDrag(event.pointerId, event.clientX, event.clientY);
}, { passive: true });
hero.addEventListener('pointerleave', () => {
  aim.x = aim.y = 0;
  cursorCoordinate.textContent = '';
  airflow?.wakeAirflow();
});

hero.addEventListener('pointerdown', event => {
  if (event.button !== 0 || event.target.closest('.hero-top, .hero-bottom')) return;
  if (airflow?.beginDrag(event.pointerId, event.clientX, event.clientY)) {
    hero.setPointerCapture(event.pointerId);
    hero.classList.add('is-dragging');
  }
});

function endHeroDrag(event) {
  if (airflow?.endDrag(event.pointerId, event.type === 'pointerup')) hero.classList.remove('is-dragging');
}

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) hero.addEventListener(type, endHeroDrag);
hero.addEventListener('keydown', event => {
  if (!airflow || event.target !== hero || !event.key.startsWith('Arrow')) return;
  event.preventDefault();
  airflow.inspectWithKey(event.key);
});

for (const link of $$('.hero-nav a, .hero-actions .action-pill')) {
  const textNode = [...link.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
  const label = textNode.textContent.trim();
  const accessibleLabel = document.createElement('span');
  accessibleLabel.className = 'visually-hidden';
  accessibleLabel.textContent = label;
  const visual = document.createElement('span');
  visual.className = 'roll-label';
  visual.setAttribute('aria-hidden', 'true');

  Array.from(label).forEach((character, index) => {
    const letter = document.createElement('span');
    letter.className = 'roll-letter';
    letter.style.setProperty('--letter', index);
    const face = document.createElement('span');
    face.textContent = character;
    letter.append(face, face.cloneNode(true));
    visual.append(letter);
  });

  link.classList.add('roll-link');
  textNode.replaceWith(accessibleLabel, visual);
}

const emailToast = $('#email-toast');
let toastTimer;
let copyRequest = 0;

async function copyAddress(address) {
  try {
    await navigator.clipboard.writeText(address);
    return true;
  } catch {
    const originalFocus = document.activeElement;
    const field = document.createElement('textarea');
    field.className = 'visually-hidden';
    field.style.position = 'fixed';
    field.value = address;
    field.readOnly = true;
    field.tabIndex = -1;
    document.body.append(field);
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, field.value.length);

    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      originalFocus?.focus({ preventScroll: true });
    }
  }
}

for (const button of $$('.copy-email')) {
  const address = $('a[href^="mailto:"]', button.closest('.email-actions')).getAttribute('href').slice('mailto:'.length);
  button.hidden = false;
  button.addEventListener('click', async () => {
    const request = ++copyRequest;
    const copied = await copyAddress(address);
    if (request !== copyRequest) return;

    clearTimeout(toastTimer);
    emailToast.textContent = copied ? 'Copied!' : `Copy manually: ${address}`;
    emailToast.classList.add('is-visible');
    toastTimer = setTimeout(() => {
      emailToast.classList.remove('is-visible');
      emailToast.textContent = '';
    }, copied ? 2200 : 6000);
  });
}

const reticle = $('#precision-reticle');
const desktopPointer = window.matchMedia('(any-hover: hover) and (any-pointer: fine)');
const pointer = { x: 0, y: 0 };
const reticlePosition = { x: 0, y: 0 };
let reticleFrame = 0;

function moveReticle() {
  reticleFrame = 0;
  const x = pointer.x - reticlePosition.x;
  const y = pointer.y - reticlePosition.y;
  const moving = Math.abs(x) + Math.abs(y) > .3;
  reticlePosition.x += x * (moving ? .32 : 1);
  reticlePosition.y += y * (moving ? .32 : 1);
  reticle.style.transform = `translate3d(${reticlePosition.x}px, ${reticlePosition.y}px, 0)`;
  if (moving) reticleFrame = requestAnimationFrame(moveReticle);
}

function hideReticle() {
  cancelAnimationFrame(reticleFrame);
  reticleFrame = 0;
  reticle.hidden = true;
}

document.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || !desktopPointer.matches || reducedMotion.matches) return;
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  if (reticle.hidden) {
    reticlePosition.x = pointer.x;
    reticlePosition.y = pointer.y;
    reticle.hidden = false;
  }
  reticle.classList.toggle('is-targeting', Boolean(event.target.closest('a, button, summary, .project-card, .schematic-stage')));
  if (!reticleFrame) reticleFrame = requestAnimationFrame(moveReticle);
}, { passive: true });
document.documentElement.addEventListener('pointerleave', hideReticle);
window.addEventListener('blur', hideReticle);
reducedMotion.addEventListener('change', hideReticle);
desktopPointer.addEventListener('change', hideReticle);

const modeButton = $('#mode-toggle');
const modeLabel = $('#mode-label');
const modeStatus = $('#mode-status');
const modeProgress = $('#mode-progress');
const modeFill = $('#mode-progress-fill');
const modePercent = $('#mode-percent');
const modeDuration = parseFloat(getComputedStyle(hero).getPropertyValue('--mode-duration'));
let studioShift = 0;
let modeFrame;
let modeTimer;

function paintStudioMode(blend, shift) {
  view.studioBlend = blend;
  studioShift = shift;
  hero.style.setProperty('--studio-blend', blend);
  hero.style.setProperty('--studio-shift', shift);
  airflow?.wakeAirflow();
}

function finishMode() {
  cancelAnimationFrame(modeFrame);
  paintStudioMode(Number(themeRoot.dataset.theme === 'light'), 0);
  themeRoot.classList.remove('is-changing-mode');
  modeStatus.textContent = modeLabel.textContent + ' active';
  clearTimeout(modeTimer);
  if (reducedMotion.matches) modeProgress.classList.remove('is-visible');
  else modeTimer = setTimeout(() => modeProgress.classList.remove('is-visible'), 240);
}

function updateThemeToggle() {
  const dark = themeRoot.dataset.theme === 'dark';
  modeButton.setAttribute('aria-pressed', dark);
  modeLabel.textContent = dark ? 'Blueprint mode' : 'Render mode';
}

modeButton.addEventListener('click', () => {
  cancelAnimationFrame(modeFrame);
  clearTimeout(modeTimer);
  const theme = themeRoot.dataset.theme === 'dark' ? 'light' : 'dark';
  if (!reducedMotion.matches) themeRoot.classList.add('is-changing-mode');
  setPageTheme(theme);
  try {
    localStorage.setItem(themeStorageKey, theme);
  } catch {
    // The toggle still applies the choice for this page visit.
  }
  updateThemeToggle();
  if (reducedMotion.matches) {
    finishMode();
    return;
  }
  modeStatus.textContent = '';
  modeProgress.classList.add('is-visible');
  modeFill.style.transform = 'scaleX(0)';
  modePercent.textContent = '0%';

  const from = view.studioBlend;
  const to = Number(theme === 'light');
  const initialShift = studioShift;
  const duration = modeDuration * Math.max(.4, Math.abs(to - from));
  const startedAt = performance.now();
  function updateProgress(now) {
    if (reducedMotion.matches) {
      finishMode();
      return;
    }
    const ratio = Math.min(1, Math.max(0, (now - startedAt) / duration));
    const ease = ratio * ratio * (3 - 2 * ratio);
    paintStudioMode(from + (to - from) * ease, Math.max(initialShift * (1 - ease), 4 * ease * (1 - ease)));
    modeFill.style.transform = `scaleX(${ease})`;
    modePercent.textContent = Math.floor(ratio * 100) + '%';
    if (ratio < 1) {
      modeFrame = requestAnimationFrame(updateProgress);
    } else finishMode();
  }

  modeFrame = requestAnimationFrame(updateProgress);
});
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches && themeRoot.classList.contains('is-changing-mode')) finishMode();
});
updateThemeToggle();
$('#hero-controls').hidden = false;

const cards = $$('.project-card');
const projects = cards.map(card => ({
  title: $('h3', card).textContent,
  category: card.dataset.category,
  description: card.dataset.description,
  blueprint: card.dataset.blueprint,
  code: card.dataset.code,
  metrics: [card.dataset.regime, card.dataset.stack, card.dataset.phase].map(metric => metric.split('|'))
}));
const metrics = $$('.metric');
const stage = $('#schematic-stage');
const canvas = $('#schematic-canvas');
const context = canvas.getContext('2d');
const schematicImage = $('#schematic-image');
let index = 0;

function drawPath(points, color = '#abedf3', width = 1.35) {
  context.beginPath();
  context.moveTo(...points[0]);
  for (const point of points.slice(1)) context.lineTo(...point);
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function drawAirfoil() {
  for (const n of [-3, -2, -1, 1, 2, 3]) {
    const y = 75 + n * 13;
    const deflection = 36 / n;
    context.beginPath();
    context.moveTo(0, y);
    context.bezierCurveTo(82, y, 78, y + deflection, 126, y + deflection);
    context.bezierCurveTo(220, y + deflection, 226, y, 320, y);
    context.strokeStyle = '#74c9dc9c';
    context.lineWidth = 1;
    context.stroke();
    drawPath([[302, y - 3], [308, y], [302, y + 3]], '#74c9dc9c', 1);
  }

  context.beginPath();
  context.moveTo(61, 77);
  context.bezierCurveTo(68, 54, 120, 43, 165, 51);
  context.bezierCurveTo(205, 56, 243, 67, 272, 73);
  context.bezierCurveTo(234, 77, 200, 83, 156, 86);
  context.bezierCurveTo(104, 92, 62, 88, 61, 77);
  context.closePath();
  context.fillStyle = '#142529';
  context.fill();
  context.strokeStyle = '#e4faff';
  context.lineWidth = 2;
  context.stroke();

  context.setLineDash([5, 4]);
  drawPath([[54, 77], [283, 73]], '#abedf3a0', 1);
  context.setLineDash([]);
}

function drawFrame() {
  const lower = [[13, 94], [63, 103], [138, 125], [237, 124], [307, 92], [269, 69], [210, 79], [124, 68], [49, 68], [13, 94]];
  const upper = [[13, 73], [63, 77], [138, 84], [237, 77], [307, 60], [269, 29], [210, 29], [124, 29], [49, 47], [13, 73]];
  drawPath(lower, '#71acb8');
  drawPath(upper, '#ecfdff', 1.9);
  for (let joint = 0; joint < upper.length - 1; joint++) {
    drawPath([lower[joint], upper[joint], lower[joint + 1]], '#b3dfe4');
  }
  drawPath([upper[1], upper[8], upper[2], upper[7], upper[3], upper[6], upper[4], upper[5]], '#99dce5');
  drawPath([lower[1], lower[8], lower[2], lower[7], lower[3], lower[6], lower[4]], '#71acb8');
}

function drawPropulsion() {
  const blocks = [[12, 'BATTERY'], [122, 'MOTOR'], [232, 'PROPELLER']];
  context.font = '11px monospace';
  context.textAlign = 'center';
  for (const [x, label] of blocks) {
    context.strokeStyle = '#abedf3';
    context.lineWidth = 1.35;
    context.strokeRect(x, 21, 76, 32);
    context.fillStyle = '#e8fcff';
    context.fillText(label, x + 38, 41);
  }
  for (const x of [88, 198]) {
    drawPath([[x, 37], [x + 28, 37]]);
    drawPath([[x + 23, 32], [x + 28, 37], [x + 23, 42]]);
  }
  drawPath([[23, 75], [23, 122], [304, 122]], '#74b3bc');
  drawPath([[24, 117], [61, 107], [93, 109], [120, 90], [151, 96], [171, 80], [206, 87], [226, 78], [263, 83], [301, 67]], '#e8fcff', 1.65);
  drawPath([[24, 115], [51, 115], [79, 110], [106, 115], [134, 106], [163, 109], [190, 98], [218, 103], [247, 93], [274, 96], [301, 91]], '#76c1cd');
}

const drawings = { cfd: drawAirfoil, structures: drawFrame, propulsion: drawPropulsion };

function drawSchematic() {
  if (!context || canvas.hidden) return;
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (!width || !height) return;

  const pixels = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * pixels);
  canvas.height = Math.round(height * pixels);
  context.setTransform(pixels, 0, 0, pixels, 0, 0);
  const scale = Math.min((width - 46) / 320, (height - 22) / 143);
  context.translate((width - 320 * scale) / 2, (height - 143 * scale) / 2);
  context.scale(scale, scale);
  context.lineJoin = 'round';
  context.lineCap = 'round';
  drawings[projects[index].category]();
  drawPath([[9, 131], [311, 131]], '#91c4cc7a', 1);
  drawPath([[9, 127], [9, 135]], '#91c4cc', 1);
  drawPath([[311, 127], [311, 135]], '#91c4cc', 1);
}

function syncSchematicImage() {
  const loaded = schematicImage.complete && schematicImage.naturalWidth > 0;
  schematicImage.hidden = !loaded;
  canvas.hidden = loaded;
  $('#drawing-view').textContent = loaded ? 'Project schematic' : 'Reference sketch';
  if (!loaded) drawSchematic();
}

schematicImage.addEventListener('load', syncSchematicImage);
schematicImage.addEventListener('error', syncSchematicImage);

function transitionSchematic(direction) {
  $$('.schematic-outgoing, .schematic-scan', stage).forEach(layer => layer.remove());
  const outgoing = (schematicImage.hidden ? canvas : schematicImage).cloneNode(false);
  outgoing.removeAttribute('id');
  outgoing.setAttribute('aria-hidden', 'true');
  outgoing.classList.add('schematic-outgoing');
  if (outgoing instanceof HTMLCanvasElement) outgoing.getContext('2d')?.drawImage(canvas, 0, 0);
  const scan = document.createElement('span');
  scan.className = 'schematic-scan';
  scan.setAttribute('aria-hidden', 'true');
  stage.append(outgoing, scan);

  outgoing.animate([
    { opacity: 1, clipPath: 'inset(0 0 0 0)' },
    { opacity: .8, clipPath: direction > 0 ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }
  ], { duration: 510, easing: 'cubic-bezier(.27,.67,.23,1)' }).finished.then(() => outgoing.remove()).catch(() => {});
  scan.animate([
    { transform: `translateX(${-51 * direction}%)`, opacity: 0 },
    { opacity: .85, offset: .24 },
    { transform: `translateX(${51 * direction}%)`, opacity: 0 }
  ], { duration: 510, easing: 'cubic-bezier(.27,.67,.23,1)' }).finished.then(() => scan.remove()).catch(() => {});
}

function updateSchematic(project) {
  $('#drawing-code').textContent = project.code;
  canvas.setAttribute('aria-label', project.description);
  schematicImage.alt = project.description;
  if (schematicImage.getAttribute('src') !== project.blueprint) schematicImage.src = project.blueprint;
  syncSchematicImage();
}

function rollDigits(target, value, direction) {
  const previous = target.dataset.readout ?? target.textContent;
  target.dataset.readout = value;
  if (!direction || reducedMotion.matches || previous === value) {
    target.textContent = value;
    return;
  }

  const oldDigits = previous.match(/\d/g) ?? [];
  let oldIndex = oldDigits.length - (value.match(/\d/g)?.length ?? 0);
  const label = document.createElement('span');
  label.className = 'visually-hidden';
  label.textContent = value;
  const visual = document.createElement('span');
  visual.className = 'odometer-visible';
  visual.setAttribute('aria-hidden', 'true');
  target.replaceChildren(label, visual);

  for (const char of value) {
    if (!/\d/.test(char)) {
      visual.append(char);
      continue;
    }
    const digit = Number(char);
    const prior = Number(oldDigits[oldIndex] ?? (digit - direction + 10) % 10);
    const delay = visual.childNodes.length * 24;
    oldIndex++;
    if (digit === prior) {
      visual.append(char);
      continue;
    }

    const slot = document.createElement('span');
    slot.className = 'odometer-slot';
    const rest = document.createElement('span');
    rest.className = 'odometer-rest is-rolling';
    rest.textContent = char;
    const wheel = document.createElement('span');
    wheel.className = 'odometer-wheel';
    const steps = ((digit - prior) * direction + 10) % 10;
    for (let step = 0; step <= steps; step++) {
      const wheelDigit = document.createElement('span');
      wheelDigit.textContent = (prior + step * direction + 10) % 10;
      if (direction > 0) wheel.append(wheelDigit);
      else wheel.prepend(wheelDigit);
    }
    slot.append(rest, wheel);
    visual.append(slot);

    const travel = `translateY(${-100 * steps / (steps + 1)}%)`;
    const frames = [{ transform: 'translateY(0)' }, { transform: travel }];
    wheel.animate(direction > 0 ? frames : frames.reverse(), {
      duration: 350 + steps * 27, delay, fill: 'both', easing: 'cubic-bezier(.18,.72,.28,1)'
    }).finished.then(() => {
      rest.classList.remove('is-rolling');
      wheel.remove();
    }).catch(() => {});
  }
}

function setMetric(metric, [label, amount, unit, detail], direction) {
  const number = $('.metric-value > span', metric);
  $('dt span', metric).textContent = label;
  rollDigits(number, amount, direction);
  $('.metric-unit', metric).textContent = unit;
  $('.metric-detail', metric).textContent = detail;
}

function showProject(nextIndex, direction = 0) {
  if (direction && !reducedMotion.matches) transitionSchematic(direction);
  const previousIndex = index;
  index = (nextIndex + projects.length) % projects.length;
  const project = projects[index];
  $('#active-project').textContent = project.title;
  const position = `${twoDigits(index + 1)} / ${twoDigits(projects.length)}`;
  rollDigits($('#slide-index'), position, direction);
  rollDigits($('#schematic-index'), position, direction);
  metrics.forEach((metric, column) => setMetric(metric, project.metrics[column], direction));
  updateSchematic(project);
  if (index !== previousIndex) hero.dispatchEvent(new CustomEvent('sceneprojectchange', { detail: project.category }));
  if (direction) $('#project-status').textContent = `${project.title}, project ${index + 1} of ${projects.length}`;
}

$('#previous').addEventListener('click', () => showProject(index - 1, -1));
$('#next').addEventListener('click', () => showProject(index + 1, 1));
reducedMotion.addEventListener('change', () => {
  if (!reducedMotion.matches) return;
  $$('.schematic-outgoing, .schematic-scan', stage).forEach(layer => layer.remove());
  showProject(index);
});
$('#dashboard').addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const direction = event.key === 'ArrowRight' ? 1 : -1;
  event.preventDefault();
  showProject(index + direction, direction);
});

cards.forEach((card, cardIndex) => {
  $('.project-link', card).addEventListener('click', () => showProject(cardIndex, Math.sign(cardIndex - index)));
});

const filterButtons = $$('.filter');
for (const button of filterButtons) {
  button.addEventListener('click', () => {
    const filter = button.dataset.filter;
    filterButtons.forEach(item => item.setAttribute('aria-pressed', item === button));
    cards.forEach(card => { card.hidden = filter !== 'all' && card.dataset.category !== filter; });
    const count = cards.filter(card => !card.hidden).length;
    $('#filter-status').textContent = `Showing ${count} ${count === 1 ? 'project' : 'projects'}`;
    window.ScrollTrigger?.refresh();
    queueScrollTelemetry();
  });
}

$('#slide-controls').hidden = false;
$('#filters').hidden = false;
showProject(0);
new ResizeObserver(drawSchematic).observe(stage);

const dialog = $('#player-dialog');
const playerSlot = $('#player-slot');
let playerTrigger;

for (const link of $$('.media-card')) {
  link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || typeof dialog.showModal !== 'function') return;
    const { youtube, video } = link.dataset;
    if (!youtube && !video) return;
    event.preventDefault();
    playerTrigger = link;
    const name = $('h3', link).textContent;
    $('#player-title').textContent = name;
    $('#player-source').href = link.href;
    let player;

    if (video) {
      player = document.createElement('video');
      player.src = video;
      player.controls = true;
      player.autoplay = true;
      player.playsInline = true;
      player.setAttribute('aria-label', name);
    } else {
      player = document.createElement('iframe');
      player.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtube)}?autoplay=1&rel=0`;
      player.title = name;
      player.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      player.referrerPolicy = 'strict-origin-when-cross-origin';
      player.allowFullscreen = true;
    }

    playerSlot.replaceChildren(player);
    dialog.showModal();
  });
}

dialog.addEventListener('close', () => {
  playerSlot.replaceChildren();
  playerTrigger?.focus({ preventScroll: true });
});

document.addEventListener('DOMContentLoaded', () => {
  const { gsap, ScrollTrigger, Lenis } = window;
  if (gsap && ScrollTrigger) gsap.registerPlugin(ScrollTrigger);
  let stopMotion;

  function configureScrollMotion() {
    stopMotion?.();
    if (reducedMotion.matches) return;
    const lenis = Lenis && new Lenis({ anchors: true, autoRaf: !gsap, smoothWheel: true, syncTouch: false, lerp: .115 });
    const tick = seconds => {
      if (reducedMotion.matches) configureScrollMotion();
      else lenis.raf(seconds * 1000);
    };

    if (lenis) {
      if (ScrollTrigger) lenis.on('scroll', ScrollTrigger.update);
      gsap?.ticker.add(tick);
    }

    const revealItems = $$('.schematic > *, .telemetry > :not(.visually-hidden), .section-heading, .project-card, .lab-item, .media-card');
    let reveals;
    if (gsap && ScrollTrigger) {
      reveals = gsap.context(() => {
        for (const item of revealItems) {
          item.setAttribute('data-scroll-reveal', '');
          gsap.fromTo(item, { opacity: .72, y: 24 }, {
            opacity: 1, y: 0, ease: 'power2.out',
            scrollTrigger: { trigger: item, start: 'top bottom', end: 'top 76%', scrub: true }
          });
        }
      });
      document.fonts.ready.then(() => ScrollTrigger.refresh());
    }

    stopMotion = () => {
      if (lenis) {
        gsap?.ticker.remove(tick);
        lenis.destroy();
      }
      reveals?.revert();
      revealItems.forEach(item => item.removeAttribute('data-scroll-reveal'));
      stopMotion = undefined;
    };
  }

  configureScrollMotion();
  reducedMotion.addEventListener('change', configureScrollMotion);
});


const airflowCanvas = $('#airflow-canvas');
const sceneLoading = $('#scene-loading');
const sceneLoadingProgress = $('#scene-loading-progress');
const sceneCaption = $('#scene-caption');
const sceneModel = $('#scene-model');
const previewHint = $('#scene-preview-hint');
const inspectionHint = $('#inspection-hint');
const w17Name = sceneModel.textContent;
const sceneNames = { cfd: w17Name, structures: 'Structural Truss', propulsion: 'Propulsion Rotor' };
setSceneStatus(w17Name, true, false);

new IntersectionObserver(([entry]) => {
  view.heroVisible = entry.isIntersecting;
  airflow?.wakeAirflow();
}).observe(hero);
document.addEventListener('visibilitychange', () => airflow?.wakeAirflow());
hero.addEventListener('sceneprojectchange', event => airflow?.setSceneCategory(event.detail));

function setSceneStatus(name, loading, interactive) {
  sceneLoading.hidden = !loading;
  sceneCaption.hidden = loading;
  sceneModel.textContent = name;
  previewHint.hidden = interactive;
  inspectionHint.hidden = !interactive;
  hero.classList.toggle('is-inspectable', interactive);
  if (interactive) {
    hero.tabIndex = 0;
    hero.setAttribute('aria-describedby', 'inspection-hint');
  } else {
    hero.removeAttribute('tabindex');
    hero.removeAttribute('aria-describedby');
  }
}

function showLiveFrame(visible) {
  hero.classList.toggle('has-live-frame', visible);
  airflowCanvas.classList.toggle('has-live-frame', visible);
  if (visible) hero.classList.add('has-entered');
  else hero.classList.remove('is-dragging');
}

function measureViewport() {
  return {
    bounds: hero.getBoundingClientRect(),
    heroWidth: hero.clientWidth,
    heroHeight: hero.clientHeight,
    width: document.documentElement.clientWidth,
    height: window.innerHeight
  };
}

function applyFlightWindow(clipPath, opacity) {
  airflowCanvas.style.clipPath = clipPath;
  airflowCanvas.style.opacity = String(opacity);
}

function createFlightTween(flight, onUpdate) {
  const { gsap, ScrollTrigger } = window;
  if (!gsap || !ScrollTrigger) return;
  return gsap.fromTo(flight, { progress: 0 }, {
    progress: 1,
    ease: 'none',
    onUpdate,
    scrollTrigger: { id: 'flight-camera', start: 0, end: 'max', scrub: 1 }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  try {
    airflow = await startAirflow({
      canvas: airflowCanvas,
      view,
      reducedMotion,
      measureViewport,
      applyFlightWindow,
      createFlightTween,
      getCategory: () => projects[index].category,
      onTelemetry: paintFlightTelemetry,
      onLoadProgress: progress => {
        sceneLoadingProgress.textContent = progress === null ? '' : ' ' + Math.round(progress * 100) + '%';
      },
      onStatus: (category, loading, live) => {
        showLiveFrame(live);
        setSceneStatus(live ? sceneNames[category] : w17Name, loading, live);
      }
    });
  } catch (error) {
    console.warn('W17 viewport could not start.', error);
    airflowCanvas.hidden = true;
    showLiveFrame(false);
    setSceneStatus(w17Name, false, false);
  }
});
