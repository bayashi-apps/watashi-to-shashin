import { memories } from './data/memories.js';
import { cycleSeconds, fadeMs, tracks } from './data/timeline.js';
import { createEffects } from './effects.js';
import { createGuestFeed } from './guests.js';
import { createWebProjectionFeed, submissionUrl } from './web-feed.js';

const screen = document.querySelector('.projection');
const field = document.querySelector('.fragments');
const afterlights = document.querySelector('.afterlights');
const narrow = matchMedia('(max-width: 759px)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const entries = new Map(memories.map(entry => [entry.id, entry]));
const images = new Map();
const fragments = new Set();
const cycleMs = cycleSeconds * 1000;
const effects = createEffects({ afterlights, images, reduced, renderedX, fadeMs });

let edgeExtension = 0;
let startedAt = 0;
let pausedAt = null;
let operatorPaused = false;
let hiddenSamples = new Set();
let pausedAnimations = [];
let nextCue = 0;
let cycle = 0;
let guestFeed;
let nextGuestAt = 0;
const cuesReplacedLastTime = new Set();

const sequence = tracks.flatMap(track => track.map((cue, index) => {
  const next = track[index + 1]?.second ?? cycleSeconds + track[0].second;
  const exitMs = (cue.exitSeconds ?? fadeMs / 1000) * 1000;
  return {
    ...cue,
    at: cue.second * 1000,
    exitMs,
    stay: (next - cue.second - (cue.restSeconds ?? .32)) * 1000 - exitMs
  };
})).sort((a, b) => a.at - b.at);

function makeFragment(entry, above = false) {
  const element = document.createElement('article');
  element.className = entry.photo ? 'fragment image' : entry.text.length > 42 ? 'fragment quote' : 'fragment whisper';
  element.style.visibility = 'hidden';
  if (entry.guest) element.classList.add('visitor-work');
  let imageBox;
  if (entry.photo) {
    const figure = document.createElement('figure');
    if (above) figure.className = 'above';
    imageBox = document.createElement('div');
    imageBox.className = 'picture';
    const image = new Image();
    image.src = entry.source ?? images.get(entry.photo).src;
    image.alt = entry.alt;
    if (entry.guest) image.style.objectFit = 'contain';
    imageBox.append(image);
    figure.append(imageBox);
    element.append(figure);
  }
  if (entry.text) {
    const words = document.createElement(entry.photo ? 'figcaption' : 'p');
    words.className = entry.photo ? 'words photo-words' : 'words';
    words.lang = entry.lang ?? 'ja';
    words.textContent = entry.text;
    (element.querySelector('figure') ?? element).append(words);
  }
  element.style.setProperty('--crop', (entry.crop ?? .5) * 100 + '%');
  field.append(element);
  return { element, imageBox, entry, above };
}

function measure(fragment, width, typeSize) {
  fragment.element.style.width = width + 'px';
  fragment.element.style.setProperty('--type', typeSize + 'px');
  if (fragment.imageBox) {
    fragment.element.style.setProperty('--image-height', width / fragment.entry.ratio + 'px');
  }
  return fragment.element.offsetHeight;
}

function renderedX(fragment) {
  const { edge, box } = fragment;
  if (edge === 'left') return -edgeExtension - box.w * .13;
  if (edge === 'right') return 1512 + edgeExtension - box.w * .87;
  return box.x;
}

function positionFragment(fragment) {
  fragment.element.style.left = renderedX(fragment) + 'px';
  fragment.element.style.top = fragment.box.y + 'px';
  keepWordsOnScreen(fragment);
}

function keepWordsOnScreen(fragment) {
  const words = fragment.element.querySelector('.words');
  if (!words) return;
  const scale = screen.getBoundingClientRect().width / 1512;
  if (!(scale > 0)) return;
  const margin = 32;
  const qr = document.body.classList.contains('with-submission-qr')
    ? document.querySelector('.submission-qr').offsetWidth + 32 : 0;
  const right = innerWidth - qr - margin;
  words.style.translate = 'none';
  const available = Math.max(1, (right - margin) / scale);
  // Give guest captions enough room for a short phrase even beside a narrow photo.
  const typeSize = Number.parseFloat(getComputedStyle(words).fontSize);
  const captionWidth = fragment.entry.guest ? Math.max(fragment.box.w, 19 * typeSize) : Infinity;
  words.style.maxWidth = Math.min(available, captionWidth) + 'px';
  const rect = words.getBoundingClientRect();
  const dx = rect.left < margin ? margin - rect.left : Math.min(0, right - rect.right);
  const dy = rect.top < margin ? margin - rect.top : Math.min(0, innerHeight - margin - rect.bottom);
  words.style.translate = `${dx / scale}px ${dy / scale}px`;
}

function placeFragment(fragment, neighbors) {
  positionFragment(fragment);
  const scale = screen.getBoundingClientRect().width / 1512;
  if (!(scale > 0)) return false;
  const words = fragment.element.querySelector('.words');
  const photo = fragment.imageBox?.getBoundingClientRect();
  const caption = words?.getBoundingClientRect();
  const margin = 32;
  const qr = document.body.classList.contains('with-submission-qr')
    ? document.querySelector('.submission-qr').offsetWidth + 32 : 0;
  const right = innerWidth - margin - qr;
  const bottom = innerHeight - margin;
  const gap = Math.max(6, 10 * scale);
  const heading = screen.querySelector('.question').getBoundingClientRect();
  const photos = [heading];
  const captions = [heading];
  for (const neighbor of neighbors) {
    if (neighbor.imageBox) photos.push(neighbor.imageBox.getBoundingClientRect());
    const label = neighbor.element.querySelector('.words');
    if (label) captions.push(label.getBoundingClientRect());
  }
  const overlaps = (rect, dx, dy, obstacle) =>
    rect.left + dx < obstacle.right + gap && rect.right + dx > obstacle.left - gap &&
    rect.top + dy < obstacle.bottom + gap && rect.bottom + dy > obstacle.top - gap;
  const captionClear = (dx, dy) => !caption || (
    caption.left + dx >= margin - .1 && caption.right + dx <= right + .1 &&
    caption.top + dy >= margin - .1 && caption.bottom + dy <= bottom + .1 &&
    !photos.some(item => overlaps(caption, dx, dy, item)) &&
    !captions.some(item => overlaps(caption, dx, dy, item))
  );
  const photoClear = (dx, dy) => !photo || !captions.some(item => overlaps(photo, dx, dy, item));
  if (photoClear(0, 0) && captionClear(0, 0) &&
      (!photo || !caption || !overlaps(caption, 0, 0, photo))) return true;

  const steps = [0, -32, 32, -64, 64, -100, 100, -150, 150, -220, 220];
  const offsets = steps.flatMap(x => steps.map(y => ({x, y})))
    .sort((a, b) => a.x ** 2 + a.y ** 2 - b.x ** 2 - b.y ** 2);
  for (const {x, y} of offsets) {
    const dx = x * scale, dy = y * scale;
    // Keep the photo's visible area inside its original stage bounds when it moves.
    if (photo && (photo.left + dx < Math.min(photo.left, 0) - .1 ||
        photo.right + dx > Math.max(photo.right, innerWidth - qr) + .1 ||
        photo.top + dy < Math.min(photo.top, 0) - .1 ||
        photo.bottom + dy > Math.max(photo.bottom, innerHeight) + .1)) continue;
    if (!photoClear(dx, dy)) continue;

    let labelNudge = 0;
    if (caption) {
      for (const nudge of steps) {
        const offset = nudge * scale;
        if (captionClear(dx, dy + offset) && (!photo || !overlaps(caption, 0, offset, photo))) {
          labelNudge = nudge;
          break;
        }
      }
      if (!captionClear(dx, dy + labelNudge * scale) ||
          (photo && overlaps(caption, 0, labelNudge * scale, photo))) continue;
    }
    fragment.element.style.left = `${renderedX(fragment) + x}px`;
    fragment.element.style.top = `${fragment.box.y + y}px`;
    if (words && labelNudge) {
      const [tx, ty] = words.style.translate.split(' ').map(Number.parseFloat);
      words.style.translate = `${tx}px ${ty + labelNudge}px`;
    }
    return true;
  }
  return false;
}

function show(cue, now, due, entry = entries.get(cue.id)) {
  const fragment = makeFragment(entry, cue.captionAbove);
  const edge = typeof cue.x === 'string' ? cue.x : null;
  if (edge) fragment.element.classList.add(`edge-${edge}`);
  fragment.element.style.setProperty('--words-x', (cue.captionX ?? 0) + 'px');
  const typeSize = entry.guest && !entry.photo ? Math.min(cue.textSize, 19) : cue.textSize;
  const h = measure(fragment, cue.width, typeSize);
  const box = { x: cue.x, y: cue.y, w: cue.width, h };
  Object.assign(fragment, { box, edge, cue, bornAt: now, exitMs: cue.exitMs,
    retireAt: due + cue.stay, removeAt: Infinity });
  const neighbors = [...fragments].filter(item => item.element.style.visibility !== 'hidden');
  if (!placeFragment(fragment, neighbors)) {
    fragment.element.remove();
    return false;
  }
  fragments.add(fragment);
  fragment.element.style.visibility = '';
  effects.animate(fragment, cue.order ?? 'together');
  effects.catchPrevious(fragment, now);
  return true;
}

const guestStopKey = 'photomovie-guests-stopped';
function guestsStopped() {
  return localStorage.getItem(guestStopKey) === '1';
}
function applyGuestStop() {
  if (!guestsStopped()) return;
  hideSubmissionQr();
  for (const fragment of fragments) {
    if (!fragment.entry.guest) continue;
    fragment.element.remove();
    fragments.delete(fragment);
    guestFeed?.releaseActive(fragment.entry);
  }
}
addEventListener('storage', event => {
  if (event.key === guestStopKey) applyGuestStop();
});

function guestForCue(cue, sample, now) {
  if (!guestFeed || guestsStopped() || guestFeed.busy()) return sample;
  const waiting = guestFeed.peek();
  if (!waiting || Boolean(waiting.source) !== Boolean(sample.photo)) return sample;
  if (waiting.source && sample.photo) {
    // Check the visible image after fitting it inside the sample slot.
    const slotHeight = cue.width / sample.ratio;
    const width = Math.min(cue.width, slotHeight * waiting.ratio);
    const height = Math.min(slotHeight, cue.width / waiting.ratio);
    if (width < (waiting.ratio < 1 ? 150 : 260) || height < (waiting.ratio < 1 ? 235 : 145)) return sample;
  }
  // First showings can use the next suitable photo slot. Replays keep the slower rhythm.
  if (waiting.played) {
    if (now < nextGuestAt) return sample;
    if (sample.photo && Math.abs(Math.log(waiting.ratio / sample.ratio)) > .25) return sample;
    if (!sample.photo && cue.width < 320) return sample;
  }

  const row = waiting;
  return {
    id: row.id, photo: row.source ? row.id : null, source: row.source,
    text: row.answer, ratio: sample.ratio, guest: true, fresh: !row.played, alt: '来場者が提供した写真'
  };
}

function advance(now) {
  effects.expire(now);
  const newPostReady = !guestsStopped() && guestFeed?.peek()?.played === 0;
  for (const fragment of fragments) {
    if (now >= fragment.removeAt) {
      fragment.element.remove();
      fragments.delete(fragment);
      if (fragment.entry.guest) guestFeed.releaseActive(fragment.entry);
    } else if (!Number.isFinite(fragment.removeAt)) {
      const replayCanFinish = newPostReady && fragment.entry.guest &&
        !fragment.entry.fresh && now - fragment.bornAt >= 5000;
      if (now >= fragment.retireAt || replayCanFinish) effects.retire(fragment, now);
    }
  }
  let cue = sequence[nextCue];
  let due = cycle * cycleMs + cue.at;
  while (due <= now) {
    if (now < due + cue.stay && !hiddenSamples.has(cue.id)) {
      const sample = entries.get(cue.id);
      // If a guest used this slot last time, give the original work its next turn.
      const restoreSample = cuesReplacedLastTime.delete(cue);
      const waiting = guestFeed?.peek();
      const fresh = waiting && !waiting.played;
      const entry = (!restoreSample || fresh) && now - due < 500 && cue.stay >= (fresh ? 5000 : 8000)
        ? guestForCue(cue, sample, now) : sample;
      const slot = entry.fresh ? { ...cue, stay: Math.min(cue.stay, 8000) } : cue;
      if (show(slot, now, due, entry)) {
        if (entry.guest) {
          const row = guestFeed.take();
          nextGuestAt = now + (row.played ? 14000 : 0);
          cuesReplacedLastTime.add(cue);
        }
      } else if (entry.guest) {
        show(cue, now, due, sample);
      }
    }
    nextCue++;
    if (nextCue === sequence.length) {
      nextCue = 0;
      cycle++;
    }
    cue = sequence[nextCue];
    due = cycle * cycleMs + cue.at;
  }
}

function hideSubmissionQr() {
  const panel = document.querySelector('.submission-qr');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  document.body.classList.remove('with-submission-qr');
  fit();
}

async function showSubmissionQr() {
  const panel = document.querySelector('.submission-qr');
  if (!panel || !guestFeed) return;
  try {
    if (guestsStopped()) {
      hideSubmissionQr();
      return;
    }
    const response = await fetch('/api/form-link', {
      cache: 'no-store', signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) {
      hideSubmissionQr();
      return;
    }
    if (!panel.hidden) return;
    const { url, preview = false } = await response.json();
    const image = panel.querySelector('img');
    image.src = '/api/form-qr.png';
    await image.decode();
    if (guestsStopped()) return;
    panel.querySelector('a').href = url;
    panel.querySelector('small').hidden = !preview;
    panel.hidden = false;
    document.body.classList.add('with-submission-qr');
    fit();
  } catch {
    hideSubmissionQr();
  } finally {
    setTimeout(showSubmissionQr, 3000);
  }
}

function fit() {
  const gutter = document.body.classList.contains('with-submission-qr')
    ? document.querySelector('.submission-qr').offsetWidth + 32 : 0;
  const width = Math.max(1, innerWidth - gutter);
  const scale = Math.min(width / 1512, innerHeight / 982);
  edgeExtension = scale > 0 ? Math.max(0, (width / scale - 1512) / 2) : 0;
  screen.style.left = width / 2 + 'px';
  screen.style.setProperty('--visible-extension', edgeExtension + 'px');
  screen.style.setProperty('--scale', scale);
  const placed = [];
  for (const fragment of fragments) {
    const visible = placeFragment(fragment, placed);
    fragment.element.style.visibility = visible ? '' : 'hidden';
    if (visible) placed.push(fragment);
  }
}

function updatePause() {
  const now=performance.now();
  if (operatorPaused || document.hidden || narrow.matches) {
    if (pausedAt===null) {
      pausedAt=now;
      pausedAnimations=screen.getAnimations({subtree:true}).filter(animation=>animation.playState==='running');
      for (const animation of pausedAnimations) animation.pause();
    }
  } else if (pausedAt!==null) {
    startedAt+=now-pausedAt;
    pausedAt=null;
    for (const animation of pausedAnimations) {
      if (animation.effect?.target?.isConnected) animation.play();
    }
    pausedAnimations=[];
  }
}

let webIntakeOpen = false;

function updateWebQr(open) {
  webIntakeOpen = open;
  if (!webIntakeOpen || guestsStopped()) {
    hideSubmissionQr();
    return;
  }
  const panel = document.querySelector('.submission-qr');
  if (!panel || !panel.hidden) return;
  panel.querySelector('a').href = submissionUrl;
  panel.querySelector('img').src = new URL('../assets/submission-qr.png', import.meta.url).href;
  panel.hidden = false;
  document.body.classList.add('with-submission-qr');
  fit();
}

function updateEvent(event,invalid) {
  hiddenSamples=new Set(event.hidden);
  operatorPaused=event.paused;
  updatePause();
  for (const fragment of fragments) {
    const entry=fragment.entry;
    if ((entry.guest && invalid.includes(entry.id)) || (!entry.guest && hiddenSamples.has(entry.id))) {
      fragment.element.remove();
      fragments.delete(fragment);
      if (entry.guest) guestFeed.releaseActive(entry);
    }
  }
}

function tick() {
  if (pausedAt===null) advance(performance.now()-startedAt);
}

addEventListener('resize',fit);
document.addEventListener('visibilitychange',updatePause);
narrow.addEventListener('change',updatePause);

// Operator shortcut. The projected stage itself has no interactive controls.
document.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.code === 'KeyB') {
    localStorage.setItem(guestStopKey, guestsStopped() ? '0' : '1');
    applyGuestStop();
    return;
  }
  if (event.key.toLowerCase() !== 'f') return;
  if (document.fullscreenElement) document.exitFullscreen()?.catch(() => {});
  else document.documentElement.requestFullscreen?.()?.catch(() => {});
});

async function start() {
  fit();
  const filenames = new Set(memories.map(entry => entry.photo).filter(Boolean));
  for (const filename of filenames) {
    const image = new Image();
    const candidates = /\.(webp|jpe?g|png)$/i.test(filename)
      ? [filename] : ['webp','jpg','jpeg','png','JPG','JPEG','PNG','WEBP'].map(ext => `${filename}.${ext}`);
    let candidate = 0;
    image.onerror = () => {
      if (++candidate < candidates.length) {
        image.src = new URL(`../assets/photos/${encodeURIComponent(candidates[candidate])}`, import.meta.url).href;
      } else console.warn('写真を読み込めませんでした:', filename);
    };
    image.src = new URL(`../assets/photos/${encodeURIComponent(candidates[0])}`, import.meta.url).href;
    images.set(filename, image);
  }
  effects.prepare();
  await Promise.allSettled([
    document.fonts.load('500 25px "Source Serif 4"', 'Photography is my language'),
    document.fonts.load('500 25px "Zen Old Mincho"', 'あなたにとって、写真とは？' +
      memories.map(entry => entry.text ?? '').join('')),
    ...sequence.filter(cue => cue.at < 9000).map(cue => images.get(entries.get(cue.id).photo)?.decode())
  ]);
  startedAt=performance.now();
  if (['localhost', '127.0.0.1'].includes(location.hostname)) {
    guestFeed = createGuestFeed(updateEvent);
    void showSubmissionQr();
  } else {
    guestFeed = createWebProjectionFeed(updateEvent, updateWebQr);
  }
  advance(0);
  updatePause();
  setInterval(tick, 120);
}

void start();
