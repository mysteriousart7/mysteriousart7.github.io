'use strict';

const { renderPage } = require('./render.cjs');
const { refreshStaticPreviews } = require('../scripts/page-data.cjs');
const initial = __PUBLIC_CATALOG__;
const endpoint = __SUPABASE_URL__ + '/functions/v1/studio/gallery';

// Pages already contains the full published gallery. Apply an artist filter
// against the same snapshot immediately, even when Supabase is unreachable.
async function refreshCatalog() {
  const path = location.pathname;
  let main = document.querySelector('main#content');
  if (!main || !['/photos.html','/designs.html','/portfolio.html','/artist.html'].includes(path)) return;
  const params = new URLSearchParams(location.search);
  const template = '<head></head><body>' + main.outerHTML.replace(/<nav class="wrap artist-filter"[\s\S]*?<\/nav>/, '') + '</body>';
  let displayed = JSON.stringify(initial);

  function apply(data, filter = false) {
    if (!Array.isArray(data?.artists) || !Array.isArray(data?.works)) return;
    refreshStaticPreviews(data.works, initial.works);
    const serialized = JSON.stringify(data);
    if (!filter && serialized === displayed) return;
    const fragment = document.createElement('template');
    fragment.innerHTML = renderPage(path, template, data, params);
    const next = fragment.content.querySelector('main#content');
    const schema = 'script[type="application/ld+json"]';
    const metadata = fragment.content.querySelector(schema);
    if (!next || !metadata) return;
    if (!main.isEqualNode(next)) {
      main.replaceWith(next);
      main = next;
    }
    const previous = document.head.querySelector(schema);
    if (previous) previous.textContent = metadata.textContent;
    displayed = serialized;
  }

  const key = 'ma-tattoo:gallery:' + __CATALOG_VERSION__;
  let snapshot = initial;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved && Date.now() - saved.time < 300000) snapshot = saved.data;
  } catch { /* Optional, including browsers with site storage disabled. */ }
  apply(snapshot, !!params.get('artist'));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(endpoint, {
      signal: controller.signal, credentials: 'omit', cache: 'no-store', priority: 'low'
    });
    if (!response.ok) return;
    const data = await response.json();
    apply(data);
    sessionStorage.setItem(key, JSON.stringify({time:Date.now(), data}));
  } finally { clearTimeout(timer); }
}
refreshCatalog().catch(() => {});
