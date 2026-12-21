'use strict';

// On Pages this runs in <head>, before the stylesheet and deferred scripts.
// The local server supplies already-filtered photos and loads this file with defer.
(() => {
  const oldLinks = new Map([
    ['#works', 'photos.html'], ['#designs', 'designs.html'],
    ['#artist', 'artist.html'], ['#qa', 'faq.html'], ['#booking', 'faq.html']
  ]);
  if (oldLinks.has(location.hash)) return location.replace('./' + oldLinks.get(location.hash));

  const embedded = JSON.parse(document.querySelector('#home-photos').textContent);
  const endpoint = typeof __COVERS_URL__ === 'string' ? __COVERS_URL__ : '';
  const normalize = endpoint && require('./scripts/cover-catalog.cjs');
  // An artist can republish a static work that was hidden at build time.
  const local = typeof __STATIC_COVERS__ === 'object' ? __STATIC_COVERS__ : embedded;
  const cacheKey = 'ma-tattoo:photos:' + (typeof __COVER_VERSION__ === 'string' ? __COVER_VERSION__ : '');
  const lastKey = 'ma-tattoo:last-cover';
  const compact = window.matchMedia('(max-width: 700px)').matches || window.navigator?.connection?.saveData;
  const source = photo => compact ? photo.small : photo.image;
  const failed = new Set();
  let photos = embedded, last, selected, frame, caption, timeout;
  try {
    last = sessionStorage.getItem(lastKey);
    const saved = endpoint && JSON.parse(sessionStorage.getItem(cacheKey));
    if (saved && Date.now() - saved.time < 300000) photos = normalize(saved.rows, local, endpoint);
  } catch { /* Private browsing and outdated caches must not block first paint. */ }

  const image = new Image();
  image.fetchPriority = 'high';
  function describe() {
    image.alt = selected ? [selected.artist + '的纹身实拍《' + selected.title + '》', selected.description].filter(Boolean).join('，') : '';
    if (!frame) return;
    frame.hidden = caption.hidden = !selected;
    if (!selected) return;
    const [title, artist] = caption.querySelectorAll('b');
    title.textContent = selected.title;
    artist.textContent = selected.artist;
    if (!image.parentNode) frame.append(image);
  }

  function show(photo) {
    const previous = selected;
    selected = photo;
    if (!photo) clearTimeout(timeout);
    if (photo && (!previous || source(previous) !== source(photo))) {
      clearTimeout(timeout);
      if (endpoint && source(photo).startsWith(endpoint + '/')) {
        timeout = setTimeout(() => {
          if (selected?.id === photo.id && !image.complete) fail();
        }, 4500);
      }
      // Start the actual image request now, even while the body is still parsing.
      image.src = source(photo);
      try { sessionStorage.setItem(lastKey, photo.id); } catch { /* optional */ }
    }
    describe();
  }

  function choose(preferLocal = false) {
    const available = photos.filter(photo => !failed.has(source(photo)));
    const sameOrigin = preferLocal ? available.filter(photo => !source(photo).startsWith('https:')) : [];
    const candidates = sameOrigin.length ? sameOrigin : available;
    const other = candidates.filter(photo => photo.id !== last);
    const pool = other.length ? other : candidates;
    show(pool[Math.floor(Math.random() * pool.length)]);
  }
  function fail() {
    if (selected) failed.add(source(selected));
    choose(true);
  }
  image.onerror = fail;
  image.onload = () => clearTimeout(timeout);
  choose();

  async function refresh() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(endpoint, {
        credentials: 'omit', cache: 'no-store', priority: 'low', signal: controller.signal
      });
      if (!response.ok) return;
      const { photos: rows } = await response.json();
      photos = normalize(rows, local, endpoint);
      // A metadata-only edit must not cause another image request or a reshuffle.
      const current = photos.find(photo => photo.id === selected?.id);
      if (current) show(current);
      else choose();
      sessionStorage.setItem(cacheKey, JSON.stringify({time: Date.now(), rows}));
    } catch { /* Keep the working snapshot when offline or storage is disabled. */ }
    finally { clearTimeout(timer); }
  }

  function mount() {
    frame = document.querySelector('.hero-image');
    caption = document.querySelector('.hero-caption');
    describe();
    if (endpoint) refresh();
  }
  if (document.readyState === 'loading') document.addEventListener('readystatechange', mount, {once: true});
  else mount();
})();
