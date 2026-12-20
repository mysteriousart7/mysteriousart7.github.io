'use strict';

const { renderPage } = require('./render.cjs');

// Bundled for static hosting. The local Node preview already renders its own catalog.
async function refreshCatalog() {
  const path = location.pathname;
  const main = document.querySelector('main#content');
  if (!main || !['/', '/index.html', '/photos.html', '/designs.html', '/portfolio.html', '/artist.html'].includes(path)) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(__SUPABASE_URL__ + '/functions/v1/studio/public', {
      headers: { apikey: __SUPABASE_PUBLISHABLE_KEY__ },
      signal: controller.signal, credentials: 'omit', cache: 'no-store'
    });
    if (!response.ok) return;
    const data = await response.json();
    if (!Array.isArray(data?.artists) || !Array.isArray(data?.works)) return;

    // Parse in a detached template. Only the public catalog and its schema change.
    const result = document.createElement('template');
    const html = '<head></head><body>' + main.outerHTML + '</body>';
    result.innerHTML = renderPage(path, html, data, new URLSearchParams(location.search));
    if (path === '/' || path === '/index.html') {
      const photos = result.content.querySelector('#home-photos');
      if (photos) document.querySelector('#home-photos').textContent = photos.textContent;
      return;
    }
    const next = result.content.querySelector('main#content');
    const schema = 'script[type="application/ld+json"]';
    const metadata = result.content.querySelector(schema);
    if (!next || !metadata) return;
    main.replaceWith(next);
    const previous = document.head.querySelector(schema);
    if (previous) previous.textContent = metadata.textContent;
  } finally {
    clearTimeout(timer);
  }
}

// On network failure, malformed data or timeout, leave the static page usable.
window.studioCatalogReady = refreshCatalog().catch(() => {});
