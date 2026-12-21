'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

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

for (const copyName of $$('.copy-name[data-copy]')) {
  const source = document.getElementById(copyName.dataset.copy);
  if (!source || !navigator.clipboard?.writeText) continue;
  const label = $('[role="status"]', copyName);
  let reset;
  copyName.hidden = false;
  copyName.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(source.textContent.trim());
      label.textContent = '已复制';
    } catch {
      label.textContent = '请手动复制';
    }
    clearTimeout(reset);
    reset = setTimeout(() => { label.textContent = '复制'; }, 2600);
  });
}

const qr = $('.qr-dialog');
if (qr && typeof qr.showModal === 'function') {
  $('.wechat-code').addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    qr.showModal();
  });
  qr.addEventListener('click', event => { if (event.target === qr) qr.close(); });
}

const viewer = $('#viewer');
if (viewer && typeof viewer.showModal === 'function') setupGallery(viewer);

// 普通链接在禁用 JavaScript 时仍可打开原图。
function setupGallery(viewer) {
  const frame = $('.viewer-frame', viewer);
  const zoom = $('.photo-zoom', frame);
  const large = $('#photo-large', zoom);
  const retry = $('.photo-retry', frame);
  const video = $('.work-video', frame);
  const strip = $('.viewer-media', viewer);
  let works = [];
  let workIndex = 0;
  let items = [], selected = 0;

  // Fit the whole original in the viewport. Inspect the chosen point at 1:1
  // using the same file, with native scrolling on both axes.
  const zoomed = () => zoom.getAttribute('aria-pressed') === 'true';
  zoom.addEventListener('click', event => {
    const expand = !zoomed();
    const rect = large.getBoundingClientRect();
    const x = event.detail ? (event.clientX - rect.left) / rect.width : .5;
    const y = event.detail ? (event.clientY - rect.top) / rect.height : .5;
    zoom.setAttribute('aria-pressed', String(expand));
    if (expand) {
      frame.scrollLeft = large.naturalWidth * x - frame.clientWidth / 2;
      frame.scrollTop = large.naturalHeight * y - frame.clientHeight / 2;
    }
  });
  large.addEventListener('load', async () => {
    const source = large.currentSrc;
    // Keep the backdrop until the full image is ready to paint. Switching
    // works or closing the dialog can interrupt an in-progress decode.
    try { await large.decode(); } catch { /* Fall back to the loaded image. */ }
    if (source !== large.src || !large.naturalWidth) return;
    zoom.hidden = false;
    frame.style.backgroundImage = '';
  });
  large.addEventListener('error', () => {
    if (large.hasAttribute('src')) retry.hidden = false;
  });
  function stopVideo() {
    if (!video.hasAttribute('src')) return;
    video.pause();
    video.hidden = true;
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
  }
  video.addEventListener('error', () => {
    if (!video.hasAttribute('src')) return;
    video.hidden = true;
    retry.hidden = false;
  });
  retry.addEventListener('click', () => showMedia(selected));

  function showMedia(index) {
    selected = index;
    const item = items[index];
    const movie = item.type === 'video';
    stopVideo();
    zoom.setAttribute('aria-pressed', 'false');
    zoom.hidden = retry.hidden = true;
    large.removeAttribute('src');
    frame.scrollTop = frame.scrollLeft = 0;
    frame.style.backgroundImage = 'url(' + JSON.stringify(item.thumb) + ')';
    retry.textContent = movie ? '视频加载失败，点击重试' : '原图加载失败，点击重试';
    if (movie) {
      video.poster = item.thumb;
      video.setAttribute('aria-label', $('#photo-title').textContent + ' · 作品视频');
      video.hidden = false;
      video.src = item.image;
    } else {
      large.src = item.image;
    }
    if (!strip.hidden) {
      [...strip.children].forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
      const active = strip.children[index];
      strip.scrollLeft = active.offsetLeft + (active.offsetWidth - strip.clientWidth) / 2;
    }
  }

  // The strip stays within a single work. Do not fetch full images or videos
  // just to draw the navigation, even if a video is the first item.
  function mediaButtons() {
    strip.hidden = items.length < 2;
    strip.replaceChildren();
    if (strip.hidden) return;
    items.forEach((item, index) => {
      const button = document.createElement('button');
      const thumb = new Image();
      button.type = 'button';
      button.dataset.type = item.type;
      button.setAttribute('aria-label', (item.type === 'video' ? '视频' : '图片') + ' ' + (index + 1));
      thumb.alt = '';
      thumb.src = item.thumb;
      button.append(thumb);
      button.addEventListener('click', () => showMedia(index));
      strip.append(button);
    });
  }

  function showWork(index) {
    workIndex = (index + works.length) % works.length;
    const piece = works[workIndex];
    const title = $('strong', piece).textContent;
    const preview = $('img', piece);
    const note = preview.alt;
    const author = '纹身师 · ' + $('.work-artist', piece).textContent;
    const placement = $('small', piece)?.textContent;
    const date = $('time', piece)?.textContent;
    const url = new URL(piece.href);
    if (preview.dataset.version) url.searchParams.set('v', preview.dataset.version);
    large.alt = [title, author, placement, date, note].filter(Boolean).join('，');
    $('#photo-title').textContent = title;
    $('.viewer-artist', viewer).textContent = [author, placement, date].filter(Boolean).join('　/　');
    $('.work-note').textContent = note;
    items = piece.dataset.media ? JSON.parse(piece.dataset.media) :
      [{type:'image', image:url.href, thumb:preview.currentSrc || preview.src}];
    mediaButtons();
    showMedia(0);
    for (const button of $$('[data-work]', viewer)) button.hidden = works.length < 2;
  }
  function stepMedia(step) {
    const index = selected + step;
    if (index >= 0 && index < items.length) showMedia(index);
    else if (works.length > 1) showWork(workIndex + step);
  }
  // The initial HTML is interactive immediately. A background refresh can
  // replace cards, so collect the current list when opening the viewer.
  document.addEventListener('click', event => {
    const piece = event.target.closest('a.piece');
    if (!piece || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    works = $$('.piece');
    showWork(works.indexOf(piece));
    viewer.showModal();
  });
  $$('[data-work]').forEach(button => button.addEventListener('click', () => showWork(workIndex + Number(button.dataset.work))));
  swipe($('.viewer-stage'), step => { if (!zoomed()) stepMedia(step); });
  $('.close', viewer).addEventListener('click', () => viewer.close());
  viewer.addEventListener('close', () => {
    if (viewer.open) return;
    stopVideo();
    large.removeAttribute('src');
    frame.style.backgroundImage = '';
    strip.replaceChildren();
    items = [];
    works = [];
  });
  viewer.addEventListener('click', event => {
    if (event.target === viewer || event.target.classList.contains('viewer-inner')) viewer.close();
  });
  viewer.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey || zoomed() || event.target === video) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      stepMedia(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
}

function swipe(element, step) {
  let start;
  element.addEventListener('touchstart', event => {
    start = event.touches.length === 1 && !event.target.closest('video') ? event.touches[0] : null;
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
