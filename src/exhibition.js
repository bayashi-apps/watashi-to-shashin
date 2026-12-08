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
  narrow.addEventListener('change', showLayout);
  showLayout();
}
