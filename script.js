'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// On GitHub Pages the catalog may be refreshed before hooks are bound.
function whenCatalogReady(start) {
  if (window.studioCatalogReady) window.studioCatalogReady.then(start);
  else start();
}

// 兼容改版前分享的首页链接。新导航直接链接到独立的 HTML 文件。
if (document.body.classList.contains('home-page')) {
  const oldLinks = new Map([
    ['#works', 'photos.html'], ['#designs', 'designs.html'],
    ['#artist', 'artist.html'], ['#qa', 'faq.html'], ['#booking', 'faq.html']
  ]);
  const target = oldLinks.get(location.hash);
  if (target) location.replace('./' + target);
  else {
    $('.hero-caption').hidden = true;
    whenCatalogReady(showCover);
  }
}

function showCover() {
  const photos = JSON.parse($('#home-photos').textContent);
  if (!photos.length) return;
  const frame = $('.hero-image');
  const caption = $('.hero-caption');
  const [title, artist] = $$('b', caption);
  const key = 'ma-tattoo:last-cover';
  const path = photo => photo.image.split(/[?#]/, 1)[0];
  let last;
  try { last = sessionStorage.getItem(key); } catch { /* Storage is optional. */ }
  const preload = document.createElement('link');
  preload.rel = 'preload';
  preload.as = 'image';
  preload.fetchPriority = 'high';
  const image = new Image();
  image.fetchPriority = 'high';
  frame.append(image);

  function choose() {
    const others = photos.filter(photo => path(photo) !== last);
    const pool = others.length ? others : photos;
    const photo = pool[Math.floor(Math.random() * pool.length)];
    photos.splice(photos.indexOf(photo), 1);
    try { sessionStorage.setItem(key, path(photo)); } catch { /* e.g. private browsing */ }
    preload.href = photo.image;
    document.head.append(preload);
    title.textContent = photo.title;
    artist.textContent = photo.artist;
    caption.hidden = false;
    image.alt = photo.artist + '的纹身实拍《' + photo.title + '》，' + photo.description;
    image.src = photo.image;
  }
  image.onerror = () => {
    if (photos.length) return choose();
    frame.hidden = caption.hidden = true;
  };
  choose();
}

const header = $('.masthead');
const menu = $('.menu-button');
const compactNav = window.matchMedia('(max-width: 900px)');

function setMenu(open) {
  header.classList.toggle('expanded', open);
  menu.setAttribute('aria-expanded', String(open));
  menu.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
}
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click', event => {
  if (!menu.contains(event.target) && header.classList.contains('expanded')) setMenu(false);
});
header.addEventListener('focusout', event => {
  if (event.relatedTarget && !header.contains(event.relatedTarget)) setMenu(false);
});
compactNav.addEventListener('change', () => setMenu(false));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && header.classList.contains('expanded')) {
    setMenu(false);
    menu.focus();
  }
});
function updateHeader() {
  header.classList.toggle('scrolled', window.scrollY > 26);
}
window.addEventListener('scroll', updateHeader, { passive: true });
window.addEventListener('pageshow', () => {
  setMenu(false);
  updateHeader();
});
updateHeader();

const copyName = $('.copy-name');
if (copyName && navigator.clipboard?.writeText) {
  const label = $('[role="status"]', copyName);
  let reset;
  copyName.hidden = false;
  copyName.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('#studio-name').textContent);
      label.textContent = '已复制';
    } catch {
      label.textContent = '请手动复制';
    }
    clearTimeout(reset);
    reset = setTimeout(() => { label.textContent = '复制'; }, 2600);
  });
}

const viewer = $('#viewer');
if (viewer && typeof viewer.showModal === 'function') whenCatalogReady(() => setupGallery(viewer));

// 普通链接在禁用 JavaScript 时仍可打开原图。
function setupGallery(viewer) {
  let large = $('#photo-large');
  const original = $('.open-original', viewer);
  const works = $$('.piece');
  let workIndex = 0;
  let pending;

  function cancelLoad() {
    if (!pending) return;
    pending.onload = pending.onerror = null;
    pending.removeAttribute('src');
    pending = null;
  }

  function loadOriginal(piece, preview, description) {
    cancelLoad();
    // Keep the selected thumbnail visible until its own full-size image is ready.
    large.src = preview.currentSrc || preview.src;
    large.alt = description;
    const url = new URL(piece.href);
    if (preview.dataset.version) url.searchParams.set('v', preview.dataset.version);
    original.href = url.href;
    original.textContent = '原图加载中…';
    const full = new Image();
    pending = full;
    full.alt = description;
    full.id = 'photo-large';
    full.onload = () => {
      full.onload = full.onerror = null;
      large.replaceWith(full);
      large = full;
      pending = null;
      original.textContent = '查看原尺寸 ↗';
    };
    full.onerror = () => {
      pending = null;
      original.textContent = '重试打开原图 ↗';
    };
    full.src = original.href;
  }

  function showWork(index) {
    workIndex = (index + works.length) % works.length;
    const piece = works[workIndex];
    const title = $('strong', piece).textContent;
    const category = $('h1, h2', piece.closest('section')).textContent;
    const preview = $('img', piece);
    const note = preview.alt;
    const author = $('.work-artist', piece).textContent;
    loadOriginal(piece, preview, [title, author, note].join('，'));
    $('.work-index').textContent = category + '　' + (workIndex + 1) + ' / ' + works.length;
    $('#photo-title').textContent = title;
    $('.viewer-artist', viewer).textContent = author;
    $('.work-note').textContent = note;
  }
  works.forEach((piece, index) => {
    piece.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      showWork(index);
      viewer.showModal();
    });
  });
  $$('[data-work]').forEach(button => button.addEventListener('click', () => showWork(workIndex + Number(button.dataset.work))));
  swipe($('.viewer-stage'), step => showWork(workIndex + step));
  $('.close', viewer).addEventListener('click', () => viewer.close());
  viewer.addEventListener('close', () => {
    if (viewer.open) return;
    cancelLoad();
    large.removeAttribute('src');
  });
  viewer.addEventListener('click', event => {
    if (event.target === viewer || event.target.classList.contains('viewer-inner')) viewer.close();
  });
  viewer.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowLeft') showWork(workIndex - 1);
    if (event.key === 'ArrowRight') showWork(workIndex + 1);
  });
}

function swipe(element, step) {
  let start;
  element.addEventListener('touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null;
  }, {passive: true});
  element.addEventListener('touchend', event => {
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.clientX;
    const dy = event.changedTouches[0].clientY - start.clientY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.7) step(dx < 0 ? 1 : -1);
    start = null;
  }, {passive: true});
  element.addEventListener('touchcancel', () => {start = null;});
}
