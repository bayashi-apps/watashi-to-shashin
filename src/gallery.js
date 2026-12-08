import { submissionUrl, watchExhibit, webPhoto } from './web-feed.js';
import { memories } from './data/memories.js';

const works = document.querySelector('.gallery-works');
const cards = document.createDocumentFragment();

for (const entry of memories) {
  const card = document.createElement(entry.photo ? 'figure' : 'article');
  card.className = 'gallery-work';
  if (entry.photo) {
    const image = new Image();
    image.alt = entry.alt || '展示写真';
    image.loading = 'lazy';
    image.decoding = 'async';
    if (entry.ratio > 0) image.style.aspectRatio = String(entry.ratio);
    const candidates = /\.(webp|jpe?g|png)$/i.test(entry.photo)
      ? [entry.photo]
      : ['webp', 'jpg', 'jpeg', 'png', 'JPG', 'JPEG', 'PNG', 'WEBP'].map(ext => entry.photo + '.' + ext);
    let index = 0;
    function loadPhoto() {
      image.src = new URL('../assets/photos/' + encodeURIComponent(candidates[index]), import.meta.url).href;
    }
    image.addEventListener('error', () => {
      if (++index < candidates.length) loadPhoto();
      else image.remove();
    });
    loadPhoto();
    card.append(image);
  }
  if (entry.text) {
    const caption = document.createElement(entry.photo ? 'figcaption' : 'p');
    caption.lang = entry.lang || 'ja';
    caption.textContent = entry.text;
    card.append(caption);
  }
  cards.append(card);
}

works.append(cards);


const visitors = document.querySelector('.gallery-visitors');
const submit = document.querySelector('.gallery-submit');
submit.href = submissionUrl;
const cardsById = new Map();
const observer = new IntersectionObserver(changes => {
  for (const {target, isIntersecting} of changes) {
    if (!isIntersecting) continue;
    observer.unobserve(target);
    webPhoto(target.dataset.id, true).then(src => { target.src = src; })
      .catch(() => { if (target.isConnected) setTimeout(() => {
        if (target.isConnected) observer.observe(target);
      }, 15000); });
  }
}, {rootMargin:'240px'});

watchExhibit(data => {
  submit.hidden = data.intake !== '受付中';
  if (data.unchanged) return;
  const keep = new Set(data.works.map(entry => entry.id));
  for (const [id, card] of cardsById) {
    if (keep.has(id)) continue;
    const image = card.querySelector('img');
    if (image) observer.unobserve(image);
    card.remove();
    cardsById.delete(id);
  }
  for (const entry of data.works) {
    if (cardsById.has(entry.id)) continue;
    const card = document.createElement(entry.has_image ? 'figure' : 'article');
    card.className = 'gallery-work';
    if (entry.has_image) {
      const image = new Image();
      image.alt = '来場者が提供した写真';
      image.dataset.id = entry.id;
      image.decoding = 'async';
      card.append(image);
      observer.observe(image);
    }
    const caption = document.createElement(entry.has_image ? 'figcaption' : 'p');
    caption.textContent = entry.answer;
    card.append(caption);
    visitors.prepend(card);
    cardsById.set(entry.id, card);
  }
  visitors.hidden = !cardsById.size;
});
