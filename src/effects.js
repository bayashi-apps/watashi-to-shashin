export function createEffects({ afterlights, images, reduced, renderedX, fadeMs }) {
  const traces = new Set();
  const lights = new Map();
  const lightSampler = document.createElement('canvas');
  lightSampler.width = lightSampler.height = 12;

  function prepare() {
    for (const [key, image] of images) {
      image.decode().then(() => {
        const light = lightFrom(image);
        if (light) lights.set(key, light);
      }).catch(() => {});
    }
  }

  function expire(now) {
    for (const trace of traces) {
      if (now >= trace.expires) {
        trace.element.remove();
        traces.delete(trace);
      }
    }
  }

  function retire(fragment, now) {
    const duration = reduced.matches ? 0 : fragment.exitMs;
    fragment.removeAt = now + duration;
    if (reduced.matches || !fragment.element.animate) return;
    leave(fragment, now);
    if (fragment.imageBox) {
      fadePhoto(fragment.element, { duration, direction: 'reverse', fill: 'forwards' });
      featherPhoto(fragment.imageBox, { duration, direction: 'reverse', fill: 'forwards' });
    } else {
      fragment.element.animate([
        { opacity: 1, filter: 'blur(0px)' },
        { opacity: 0, filter: 'blur(9px)' }
      ], { duration, easing: 'cubic-bezier(.48,0,.72,1)', fill: 'forwards' });
    }
  }

  function lightFrom(image) {
    if (!image?.naturalWidth) return null;
    const context = lightSampler.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, 12, 12);
    const { data } = context.getImageData(0, 0, 12, 12);
    let sum = 0;
    let x = 0, y = 0, red = 0, green = 0, blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3);
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const brightness = (.21 * r + .72 * g + .07 * b) / 255;
      const weight = Math.pow(brightness, 2.7) * (.35 + chroma / 110);
      sum += weight;
      x += ((i / 4) % 12) * weight;
      y += Math.floor(i / 48) * weight;
      red += r * weight;
      green += g * weight;
      blue += b * weight;
    }
    if (!sum) return null;
    const pastel = (channel, paper) => Math.round(.65 * paper + .35 * channel / sum);
    return {
      x: 20 + x / sum / 11 * 60, y: 20 + y / sum / 11 * 60,
      color: `rgb(${pastel(red, 246)} ${pastel(green, 239)} ${pastel(blue, 223)})`
    };
  }

  function leave(fragment, now) {
    if (!fragment.imageBox || reduced.matches || !fragment.element.animate) return;
    const light = lights.get(fragment.entry.photo);
    if (!light) return;
    const { y, w } = fragment.box;
    const x = renderedX(fragment);
    const height = fragment.imageBox.offsetHeight;
    const imageY = y + (fragment.above ? fragment.box.h - height : 0);
    const glow = document.createElement('div');
    glow.className = 'afterlight';
    glow.style.cssText = `left:${x - w * .24}px;top:${imageY - height * .28}px;width:${w * 1.48}px;height:${height * 1.56}px;--light:${light.color};--spot-x:${light.x}%;--spot-y:${light.y}%`;
    afterlights.append(glow);
    const center = { x: x + w / 2, y: imageY + height / 2 };
    traces.add({ element: glow, at: now, expires: now + 6160, center, color: light.color });
    glow.animate([
      { opacity: 0, transform: 'scale(.93)' },
      { opacity: .8, transform: 'scale(1.045)', offset: .36 },
      { opacity: .42, transform: 'scale(1.12)', offset: .67 },
      { opacity: 0, transform: 'scale(1.22)' }
    ], { duration: 6150, easing: 'ease-out', fill: 'both' });
  }

  function catchPrevious(fragment, now) {
    if (!fragment.imageBox || reduced.matches || !fragment.element.animate) return;
    const { y, w, h } = fragment.box;
    const x = renderedX(fragment);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const nearby = [...traces]
      .filter(trace => now - trace.at < 5100)
      .map(trace => ({ ...trace, distance: Math.hypot(cx - trace.center.x, cy - trace.center.y) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (!nearby || nearby.distance > 570) return;
    const glint = document.createElement('div');
    glint.className = 'caught-light';
    glint.style.cssText = `--light:${nearby.color};--spot-x:${nearby.center.x > cx ? 100 : 0}%;--spot-y:${nearby.center.y > cy ? 82 : 18}%`;
    fragment.imageBox.append(glint);
    const animation = glint.animate([{ opacity: .68 }, { opacity: 0 }], { duration: 4200, easing: 'ease-out' });
    animation.finished.then(() => glint.remove(), () => glint.remove());
  }

  function featherPhoto(imageBox, options) {
    // Reach the final edge before the opacity finishes; the hold uses that same edge.
    imageBox.animate([
      { '--photo-feather': '26px', easing: 'ease-in-out' },
      { '--photo-feather': '0px', offset: .8 },
      { '--photo-feather': '0px' }
    ], { duration: fadeMs, ...options });
  }

  function fadePhoto(target, options) {
    return target.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: fadeMs, easing: 'cubic-bezier(.33,.18,.67,.82)', ...options
    });
  }

  function animate(fragment, sequence) {
    const { element, imageBox } = fragment;
    if (reduced.matches || !element.animate) return;
    const words = element.querySelector('.words');
    const fadeWords = (target, delay = 0) => target.animate([
      { opacity: 0 }, { opacity: 1 }
    ], { duration: fadeMs, delay, easing: 'cubic-bezier(.4,.03,.55,.95)', fill: 'backwards' });
    if (!imageBox) {
      fadeWords(element);
      words.animate([{ filter: 'blur(4px)' }, { filter: 'none' }], {
        duration: fadeMs, easing: 'ease-out', fill: 'backwards'
      });
      return;
    }

    const staged = words && sequence !== 'together';
    const imageDelay = staged && sequence === 'words-first' ? 1130 : 0;
    const photoTiming = { delay: imageDelay, fill: 'backwards' };
    fadePhoto(staged ? imageBox : element, photoTiming);
    featherPhoto(imageBox, photoTiming);
    if (staged) fadeWords(words, sequence === 'image-first' ? 1360 : 0);
  }

  return { prepare, expire, retire, animate, catchPrevious };
}
