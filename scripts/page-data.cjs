'use strict';

const { isPlacementMockup } = require('./placement-mockups.cjs');

const origin = 'https://ma-tattoo.com';
const cover = origin + '/assets/brand/front.jpg';
const studio = { '@id': origin + '/#studio' };
const site = { '@id': origin + '/#website' };
const pages = {
  '/': ['玄古道印｜新中式纹身工作室 · 西安与洛杉矶',
    '玄古道印，西安与洛杉矶的新中式纹身工作室。浏览纹身实拍与设计稿，了解纹身师和收费标准。可通过微信 xuangudaoyin、邮箱或小红书联系工作室。'],
  '/photos.html': ['纹身实拍｜玄古道印', '浏览玄古道印的纹身实拍，查看每件作品的纹身师、图案与部位，放大原图欣赏细节。'],
  '/designs.html': ['设计稿｜玄古道印', '浏览玄古道印的纹身设计稿，了解纹身师如何安排图案、色彩与留白。'],
  '/portfolio.html': ['全部作品｜玄古道印', '浏览玄古道印的纹身实拍与设计稿，了解每件作品的纹身师和纹身部位。'],
  '/artist.html': ['纹身师｜玄古道印', '认识玄古道印的纹身师团队，了解每位纹身师的创作风格、公开作品与每小时收费标准。'],
  '/faq.html': ['常见问题｜玄古道印', '了解纹身预约流程、尺寸测量和纹身师收费标准，查看线上与线下学徒课程的学费及纹身师驻店合作方式。']
};

// Read only visible content from the site's own templates, including filtered pages.
// Remove markup before decoding entities so escaped artist input stays plain text.
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
const plain = (value = '') => value.replace(/<\/p>/g, ' ').replace(/<[^>]*>/g, '')
  .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, key) => entities[key]).replace(/\s+/g, ' ').trim();
const text = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const storage = 'https://dpnehieoqdnxeaqdmrqp.supabase.co/storage/v1/object/';
const coverEndpoint = 'https://dpnehieoqdnxeaqdmrqp.supabase.co/functions/v1/studio/covers';
const galleryEndpoint = 'https://dpnehieoqdnxeaqdmrqp.supabase.co/functions/v1/studio/gallery';
function safeImage(path) {
  if (typeof path !== 'string' || /[\s\\,"'<>\x00-\x1f]/.test(path)) return false;
  if (/^\.?\/(?!\/).+/.test(path)) return true;
  if (path.startsWith(coverEndpoint + '/')) {
    return /^\/[\w-]+\/(?:small|large)\?v=[a-f0-9-]{36}$/.test(path.slice(coverEndpoint.length));
  }
  if (path.startsWith(galleryEndpoint + '/')) {
    return /^\/(?:work\/[\w-]+\/(?:thumb|full)|artist\/[\w-]+\/avatar)\?v=[a-f0-9-]{36}$/.test(path.slice(galleryEndpoint.length));
  }
  // URL normalisation also resolves encoded path traversal.
  return path.startsWith(storage) && new URL(path).href.startsWith(storage);
}

function publicImage(path) {
  if (!safeImage(path)) return;
  const url = new URL(path, origin);
  if (path.startsWith(storage) && (!url.href.startsWith(storage + 'public/') || url.search)) return;
  return url.href;
}

// The deployed snapshot owns URLs for its own static files. Cached catalogs
// may still point to older sizes. Never replace a work uploaded in the studio.
function refreshStaticPreviews(works, originals) {
  const byId = new Map(originals.map(w => [w.id, w]));
  for (const work of works) {
    const snapshot = byId.get(work.id);
    if (!snapshot) continue;
    const original = [snapshot, ...(snapshot.media || [])].find(item => item.image?.startsWith('/images/'));
    if (!original?.thumb) continue;
    const source = { ...original, id: work.id };
    if (isPlacementMockup(source) && isPlacementMockup(work, 'photos')) {
      work.kind = 'design';
      work.image = source.image;
      const description = String(work.description || '').trim();
      if (!description.includes('AI 上身效果图')) {
        work.description = description + (description && !/[。！？]$/.test(description) ? '。' : '') + 'AI 上身效果图。';
      }
    }
    for (const item of [work, ...(work.media || [])]) {
      if (item.image !== source.image) continue;
      item.thumb = source.thumb;
      item.srcset = source.srcset || '';
    }
  }
}

// This treatment belongs to one source portrait. A later upload, cleared
// portrait or disabled profile must never be replaced by the old picture.
function portraitForSite(artist) {
  const version = '01d2e877-9f2a-4ddd-9807-f8df04d9ab3a';
  const image = artist.avatar;
  if (artist.id === 'yuqi' && (image === galleryEndpoint + '/artist/yuqi/avatar?v=' + version ||
      (typeof image === 'string' && image.startsWith(storage + 'sign/studio-media/' + version + '/avatar.webp?')))) {
    return '/images/yuqi/portrait.webp';
  }
  return image;
}

// The home page and gallery use the same preview. Keep old uploads readable.
function coverPhoto(work, artist = work.artist) {
  const { id, title, description = '', thumb } = work;
  if (work.image.startsWith('/images/') && thumb) return {id, title, artist, description, image:thumb, small:thumb};
  const preview = work.srcset?.split(',').pop().trim().split(/\s+/)[0];
  const image = work.cover || preview || work.thumb || work.image;
  return { id, title, artist, description, image, small: work.coverSmall || image };
}

// The first photo is a no-script fallback. It must come from the same public selection.
function withCovers(html, photos) {
  const pool = photos.filter(photo => safeImage(photo.image) && safeImage(photo.small));
  const cover = pool.find(photo => photo.image.startsWith('/assets/') || photo.image.startsWith('./assets/')) || pool[0];
  const json = JSON.stringify(pool).replaceAll('<', '\\u003c');
  const fallback = cover ? '<noscript><img src="' + text(cover.image) + '" alt="' +
    text([cover.artist + '的纹身实拍《' + cover.title + '》', cover.description].filter(Boolean).join('，')) + '" fetchpriority="high"></noscript>' : '';
  return html
    .replace(/<div class="hero-image">[\s\S]*?<\/div>/, () =>
      '<div class="hero-image">\n        <script type="application/json" id="home-photos">' + json + '</script>\n        ' + fallback + '\n      </div>')
    .replace(/<p class="hero-caption"[^>]*>[\s\S]*?<\/p>/, () =>
      '<p class="hero-caption"' + (cover ? '' : ' hidden') + '><img src="./assets/leaf.svg" alt="" width="31" height="29"><b>' +
      text(cover?.title) + '</b><span></span><b>' + text(cover?.artist) + '</b></p>');
}

function team(html) {
  return [...html.matchAll(/<article class="artist-card" id="(artist-[\w-]+)"[^>]*>([\s\S]*?)<\/article>/g)]
    .map(([, id, card]) => {
      const photo = publicImage(plain(card.match(/<img [^>]*\bsrc="([^"]+)"/)?.[1]));
      return {
        '@type': 'Person', '@id': origin + '/artist.html#' + id,
        name: plain(card.match(/<h2[^>]*>(.*?)<\/h2>/)?.[1]), jobTitle: '纹身师', worksFor: studio,
        ...(photo && { image: photo })
      };
    }).filter(person => person.name);
}

function questions(html) {
  return [...html.matchAll(/<article>\s*<h2>(.*?)<\/h2>([\s\S]*?)<\/article>/g)]
    .map(([, question, answer]) => ({
      '@type': 'Question', name: plain(question),
      acceptedAnswer: { '@type': 'Answer', text: plain(answer.replace(/<a class="about-link"[\s\S]*?<\/a>/g, '')) }
    }));
}

function* visibleWorks(html) {
  for (const [, path, attrs, card] of html.matchAll(/<a class="piece" href="\.?([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g)) {
    const title = plain(card.match(/<strong>(.*?)<\/strong>/)?.[1]);
    const artist = plain(card.match(/<span class="work-artist">([\s\S]*?)<\/span>/)?.[1]).replace(/^纹身师\s*·\s*/, '');
    const artistId = attrs.match(/data-artist-id="([\w-]+)"/)?.[1] || path.match(/^\/images\/([\w-]+)\//)?.[1];
    const placement = plain(card.match(/<small>(.*?)<\/small>/)?.[1]);
    const description = plain(card.match(/<img [^>]*\balt="([^"]*)"/)?.[1]);
    const id = attrs.match(/data-work-id="([\w-]+)"/)?.[1];
    const thumb = plain(card.match(/<img [^>]*\bsrc="([^"]+)"/)?.[1]);
    const date = card.match(/<time datetime="(\d{4}-\d{2}-\d{2})"/)?.[1];
    const video = attrs.includes('data-cover-type="video"');
    yield { id, title, artist, artistId, placement, description, image: video ? thumb : plain(path), thumb, date };
  }
}

function artworks(html) {
  const entries = [];
  for (const { title, artist, artistId, placement, description, date, image: path } of visibleWorks(html)) {
    const creator = { '@type': 'Person', name: artist };
    if (artistId) creator['@id'] = origin + '/artist.html#artist-' + artistId;
    const image = publicImage(path);
    const item = {
      '@type': 'VisualArtwork', name: title, ...(description && { description }),
      ...(date && { dateCreated: date }),
      ...(image && { '@id': image + '#artwork', image }),
      ...(placement && { keywords: [placement] }),
      ...(artist && { creator })
    };
    entries.push({ '@type': 'ListItem', position: entries.length + 1, item });
  }
  return { '@type': 'ItemList', itemListElement: entries };
}

function withMetadata(pathname, html) {
  const path = pathname === '/index.html' ? '/' : pathname;
  if (!Object.hasOwn(pages, path)) return html;
  const url = origin + path;
  const [title, description] = pages[path];
  const body = html.slice(html.indexOf('<body'));
  const page = {
    '@type': 'WebPage', '@id': url + '#page', url, name: title, description,
    inLanguage: 'zh-CN', isPartOf: site
  };
  if (path === '/') {
    page.mainEntity = studio;
  } else if (path === '/faq.html') {
    page['@type'] = 'FAQPage';
    page.mainEntity = questions(body);
  } else {
    page['@type'] = 'CollectionPage';
    page.mainEntity = path === '/artist.html' ? team(body) : artworks(body);
  }

  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      { ...studio, '@type': 'Organization', name: '玄古道印', alternateName: 'Mysterious Art',
        url: origin + '/', logo: cover, email: 'mysteriousart7@gmail.com',
        description: '玄古道印是一间位于西安与洛杉矶的新中式纹身工作室。',
        areaServed: [{ '@type': 'City', name: '西安', alternateName: 'Xi’an' },
          { '@type': 'City', name: '洛杉矶', alternateName: 'Los Angeles' }] },
      { ...site, '@type': 'WebSite', name: '玄古道印', url: origin + '/', publisher: studio, inLanguage: 'zh-CN' },
      page
    ]
  };
  // Never allow user-supplied text to close the script element.
  const json = JSON.stringify(graph).replaceAll('<', '\\u003c');
  const block = `  <!-- studio:metadata -->
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="${url}">
  <meta name="robots" content="index,follow,max-image-preview:large">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="zh_CN">
  <meta property="og:site_name" content="玄古道印">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${cover}">
  <meta property="og:image:alt" content="玄古道印的扇形双眼标志与店名题字">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${cover}">
  <script type="application/ld+json">${json}</script>
  <!-- /studio:metadata -->`;

  return html.replace(/<head>[\s\S]*?<\/head>/, head => {
    const marker = /[ \t]*<!-- studio:metadata -->[\s\S]*?<!-- \/studio:metadata -->/;
    if (marker.test(head)) return head.replace(marker, () => block);
    const original = head.replace(/[ \t]*(?:<title>.*?<\/title>|<meta name="description"[^>]*>)\r?\n?/g, '');
    return original.replace('</head>', () => block + '\n</head>');
  });
}

module.exports = { pages, withMetadata, withCovers, coverPhoto, visibleWorks, safeImage, text, refreshStaticPreviews, portraitForSite };
