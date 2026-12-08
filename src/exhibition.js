import { submissionUrl } from './web-feed.js';

const narrow = matchMedia('(max-width: 759px)');
const gallery = document.querySelector('.gallery');
let galleryModule;
let projectionModule;

function showLayout() {
  const mobile = narrow.matches;
  gallery.hidden = !mobile;
  if (mobile) {
    galleryModule ??= import('./gallery.js');
  } else {
    projectionModule ??= import('./projection.js');
  }
}

if (location.protocol !== 'file:') {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) {
    const panel = document.querySelector('.submission-qr');
    panel.querySelector('a').href = submissionUrl;
    panel.querySelector('img').src = new URL('../assets/submission-qr.png', import.meta.url).href;
    panel.hidden = false;
    document.body.classList.add('with-submission-qr');
  }
  narrow.addEventListener('change', showLayout);
  showLayout();
}
