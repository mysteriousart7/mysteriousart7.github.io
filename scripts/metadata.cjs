'use strict';

const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const origin = 'https://ma-tattoo.com';
const cover = origin + '/assets/brand/front.jpg';
const studio = { '@id': origin + '/#studio' };
const site = { '@id': origin + '/#website' };
const pages = {
  '/': ['玄古道印｜新中式纹身工作室 · 西安与洛杉矶',
    '玄古道印，西安与洛杉矶的新中式纹身工作室。浏览纹身实拍和设计稿，认识纹身师。在小红书搜索「玄古道印」私信咨询。'],
  '/photos.html': ['纹身实拍｜玄古道印', '浏览玄古道印的纹身实拍，查看每件作品的纹身师、图案与部位，放大原图欣赏细节。'],
  '/designs.html': ['设计稿｜玄古道印', '浏览玄古道印的纹身设计稿，了解纹身师如何安排图案、色彩与留白。'],
  '/portfolio.html': ['全部作品｜玄古道印', '浏览玄古道印的纹身实拍与设计稿，了解每件作品的纹身师、题材和纹身部位。'],
  '/artist.html': ['纹身师｜玄古道印', '认识玄古道印的纹身师团队，了解个人风格与公开作品。'],
  '/faq.html': ['常见问题｜玄古道印', '纹身预约需要准备什么？了解如何描述图案、颜色与部位，测量尺寸，以及如何与我们确认费用和到店时间。']
};

// Read only visible content from the site's own templates, including filtered pages.
// Remove markup before decoding entities so escaped artist input stays plain text.
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
const plain = (value = '') => value.replace(/<\/p>/g, ' ').replace(/<[^>]*>/g, '')
  .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, key) => entities[key]).replace(/\s+/g, ' ').trim();

function team(html) {
  return [...html.matchAll(/<article class="artist-card" id="(artist-[\w-]+)"[^>]*>([\s\S]*?)<\/article>/g)]
    .map(([, id, card]) => {
      const photo = card.match(/<img [^>]*\bsrc="\.?((?:\/images|\/media)\/[^"]+)"/)?.[1];
      return {
        '@type': 'Person', '@id': origin + '/artist.html#' + id,
        name: plain(card.match(/<h2[^>]*>(.*?)<\/h2>/)?.[1]), jobTitle: '纹身师', worksFor: studio,
        ...(photo && { image: origin + photo })
      };
    }).filter(person => person.name);
}

function questions(html) {
  return [...html.matchAll(/<article>\s*<h2>(.*?)<\/h2>([\s\S]*?)<\/article>/g)]
    .map(([, question, answer]) => ({
      '@type': 'Question', name: plain(question),
      acceptedAnswer: { '@type': 'Answer', text: plain(answer) }
    }));
}

function artworks(html) {
  const entries = [];
  for (const [, path, attrs, card] of html.matchAll(/<a class="piece" href="\.?((?:\/images|\/media)\/[^"]+)"([^>]*)>([\s\S]*?)<\/a>/g)) {
    const name = plain(card.match(/<strong>(.*?)<\/strong>/)?.[1]);
    const artist = plain(card.match(/<span class="work-artist">([\s\S]*?)<\/span>/)?.[1]).replace(/^纹身师\s*·\s*/, '');
    const artistId = attrs.match(/data-artist-id="([\w-]+)"/)?.[1] || path.match(/^\/images\/([\w-]+)\//)?.[1];
    const creator = { '@type': 'Person', name: artist };
    if (artistId) creator['@id'] = origin + '/artist.html#artist-' + artistId;
    const keywords = plain(card.match(/<small>(.*?)<\/small>/)?.[1]).split(' · ').filter(Boolean);
    const image = origin + path;
    const item = {
      '@type': 'VisualArtwork', '@id': image + '#artwork', name, image,
      description: plain(card.match(/<img [^>]*\balt="([^"]*)"/)?.[1]),
      ...(keywords.length && { keywords }),
      ...(artist && { creator })
    };
    entries.push({ '@type': 'ListItem', position: entries.length + 1, item });
  }
  return { '@type': 'ItemList', numberOfItems: entries.length, itemListElement: entries };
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
        url: origin + '/', logo: cover, description: '玄古道印是一间位于西安与洛杉矶的新中式纹身工作室。',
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

function generate(staged) {
  const root = join(__dirname, '..');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const updates = new Map();
  for (const path of Object.keys(pages)) {
    const file = path === '/' ? 'index.html' : path.slice(1);
    const html = staged ? git('show', ':' + file) : readFileSync(join(root, file), 'utf8');
    const updated = withMetadata(path, html);
    if (html === updated) continue;
    if (staged && readFileSync(join(root, file), 'utf8') !== html) {
      throw Error(file + ' 有未暂存的更改。请先运行 node scripts/metadata.cjs，再暂存需要提交的内容。');
    }
    updates.set(file, updated);
  }
  // Validate every pending write first so a conflict cannot leave half a batch on disk.
  for (const [file, html] of updates) writeFileSync(join(root, file), html);
  if (staged && updates.size) git('add', '--', ...updates.keys());
  console.log('Updated metadata for ' + updates.size + ' pages.');
}

if (require.main === module) {
  try { generate(process.argv.includes('--staged')); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { withMetadata };
