'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Use the existing site as the layout, not as the database after initialization.
const templates = new Map(['index', 'artist', 'photos', 'designs', 'portfolio', 'faq'].map(name =>
  ['/' + name + '.html', readFileSync(join(__dirname, '..', name + '.html'), 'utf8')]));
const cards = html => [...html.matchAll(/<a class="piece" href="\.([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
const text = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const local = path => /^\/(?!\/)[^\s\\,"'<>]+$/.test(path) ? text(path) : '';

function seed() {
  const page = templates.get('/artist.html');
  const artist = {
    id: 'zhimo', email: '', role: 'admin', active: true,
    name: page.match(/<h1 id="artist-title">.*?<\/span>([^<]+)<\/h1>/)[1],
    bio: [...page.match(/<div class="prose">([\s\S]*?)<\/div>/)[1].matchAll(/<p>(.*?)<\/p>/g)]
      .map(match => match[1]).join('\n\n'),
    avatar: page.match(/<img fetchpriority="high" src="\.([^"]+)"/)[1],
    englishName: '', city: '', specialty: '', instagram: '', xiaohongshu: '', available: true
  };
  const kinds = new Map();
  for (const kind of ['photo', 'design']) {
    for (const [, image] of cards(templates.get('/' + kind + 's.html'))) kinds.set(image, kind);
  }
  const timestamp = new Date().toISOString();
  const works = cards(templates.get('/portfolio.html')).map(([, image, card]) => {
    const kind = kinds.get(image);
    if (!kind) throw Error('Missing category for ' + image);
    const [, title, placement, theme] = card.match(/<strong>([^<]+)<\/strong><small>(.*?) · (.*?)<\/small>/);
    const [, thumb, srcset] = card.match(/<img src="\.([^"]+)" srcset="([^"]+)"/);
    const [, width, height] = card.match(/width="(\d+)" height="(\d+)"/);
    return {
      id: 'seed-' + image.split('/').pop().split('-')[0], artistId: artist.id,
      title, description: card.match(/alt="([^"]*)"/)[1], kind, placement, theme,
      style: '', color: '', size: '', date: '', featured: false, consent: false, status: 'published',
      image, thumb, srcset: srcset.replaceAll('./assets/', '/assets/'),
      width: Number(width), height: Number(height), createdAt: timestamp, updatedAt: timestamp
    };
  });
  return { artist, works };
}

function card(work, index, author) {
  const { width, height } = work;
  const ratio = Math.min(1.7, Math.max(.38, width / height)).toFixed(3);
  const title = text(work.title);
  const caption = [work.placement, work.theme, author].filter(Boolean).map(text).join(' · ');
  const srcset = (work.srcset || '').split(',').map(part => {
    const [url, size] = part.trim().split(/\s+/);
    return local(url) && /^\d+w$/.test(size) ? local(url) + ' ' + size : '';
  }).filter(Boolean).join(', ');
  const lazy = index >= 2;
  return `<a class="piece" href="${local(work.image)}" aria-label="查看《${title}》原图" style="--ratio:${ratio}">
    <span class="thumb"><img src="${local(work.thumb)}" srcset="${srcset}"
      sizes="${lazy ? 'auto, ' : ''}(max-width: 900px) 43vw, min(21vw, 400px)"
      width="${Number(width)}" height="${Number(height)}" loading="${lazy ? 'lazy' : 'eager'}"
      decoding="async" alt="${text(work.description)}"></span>
    <span class="work-copy"><span><strong>${title}</strong><small>${caption}</small></span>
      <svg class="icon" aria-hidden="true"><use href="#icon-view"/></svg></span>
  </a>`;
}

function gallery(group, works, authors) {
  const list = works.filter(w => w.kind + 's' === group);
  const columns = group === 'photos' ? 4 : 5;
  let rows = '';
  for (let i = 0; i < list.length; i += columns) {
    const row = list.slice(i, i + columns);
    const body = row.map((w, j) => card(w, i + j, authors?.get(w.artistId)?.name)).join('\n');
    // Maintain normal card sizes on a partially filled last row.
    rows += `<div class="gallery-row" style="width:${100 * row.length / columns}%">${body}</div>`;
  }
  return `<div class="gallery ${group}">${rows || '<p class="prose">暂无公开作品</p>'}</div>`;
}

function profile(artist) {
  const name = text(artist.name);
  const portrait = local(artist.avatar);
  const details = [artist.englishName, artist.city, artist.specialty].filter(Boolean).map(text).join(' · ');
  const contacts = [artist.instagram && 'Instagram ' + artist.instagram,
    artist.xiaohongshu && '小红书 ' + artist.xiaohongshu].filter(Boolean).map(text).join(' · ');
  const bio = (artist.bio || '').split(/\n+/).filter(Boolean).map(p => '<p>' + text(p) + '</p>').join('');
  return `<section class="artist" aria-label="${name}" style="flex:1">
    <div class="artist-visual"><img src="${portrait || '/assets/fan.png'}" alt="${portrait ? name + '的肖像' : ''}"></div>
    <div class="artist-text">
      <p class="eyebrow" lang="en">Tattoo Artist</p>
      <h1><span>纹身师</span>${name}</h1>
      <div class="prose">${details ? '<p>' + details + '</p>' : ''}${bio}
        ${contacts ? '<p>' + contacts + '</p>' : ''}${artist.available ? '' : '<p>暂停预约</p>'}</div>
      <a class="discover" href="/portfolio.html?artist=${encodeURIComponent(artist.id)}">
        <svg class="icon" aria-hidden="true"><use href="#icon-gallery"/></svg>探索作品
      </a>
    </div>
  </section>`;
}

function home(html, works, artists) {
  const cover = works.find(w => w.featured) || works.find(w => w.id === 'seed-1C2F4BEC') ||
    works.find(w => w.kind === 'photo') || works[0];
  const image = cover && local(cover.image);
  return html
    .replace(/<link rel="preload"[^>]+>/, () => image ? `<link rel="preload" href="${image}" as="image">` : '')
    .replace(/<div class="hero-image">[\s\S]*?<\/div>/, () => image ?
      `<div class="hero-image"><img alt="${text(cover.description)}" src="${image}" fetchpriority="high"></div>` : '')
    .replace(/<p class="hero-caption">[\s\S]*?<\/p>/, () => image ?
      `<p class="hero-caption"><img src="/assets/leaf.svg" alt="" width="31" height="29">${text(cover.title)}<span></span>${text(artists.get(cover.artistId).name)}</p>` : '');
}

function render(pathname, { artists, works }, searchParams = new URLSearchParams()) {
  const path = pathname === '/' ? '/index.html' : pathname;
  let html = templates.get(path);
  if (!html) return null;
  const active = artists.filter(a => a.active !== false);
  const byId = new Map(active.map(a => [a.id, a]));
  const filter = searchParams.get('artist');
  const selected = filter ? active.filter(a => a.id === filter) : active;
  const published = works.filter(w => w.status === 'published' && byId.has(w.artistId));
  const displayName = active.length === 1 ? text(active[0].name) : '';
  html = html.replace(/ · 之墨|纹身师之墨|之墨/g, token => {
    if (token === ' · 之墨') return displayName ? ' · ' + displayName : '';
    if (token === '纹身师之墨') return '纹身师' + displayName;
    return displayName || '纹身师';
  });

  if (path === '/index.html') return home(html, published, byId);
  if (path === '/faq.html') return html;
  if (path === '/artist.html') {
    const content = selected.map(profile).join('') || '<p class="wrap section prose">暂无公开的纹身师资料</p>';
    return html.replace(/<main id="content">[\s\S]*?<\/main>/, () =>
      `<main id="content" style="flex-direction:column;overflow-wrap:anywhere">${content}</main>`);
  }

  const list = filter ? published.filter(w => w.artistId === filter) : published;
  const authors = !filter && active.length > 1 ? byId : null;
  const selector = active.length > 1 || filter ?
    `<nav class="wrap" aria-label="按纹身师浏览" style="display:flex;gap:1.5em;flex-wrap:wrap;padding-top:2rem">
      <a href="${path}"${!filter ? ' style="color:var(--gold)"' : ''}>全部纹身师</a>
      ${active.map(a => `<a href="${path}?artist=${encodeURIComponent(a.id)}"${filter === a.id ? ' style="color:var(--gold)"' : ''}>${text(a.name)}</a>`).join('')}
    </nav>` : '';
  return html.replace('<main id="content">', () => '<main id="content" style="overflow-wrap:anywhere">' + selector)
    .replace(/<div class="gallery (photos|designs)">[\s\S]*?<\/div>(?=\s*<\/div>\s*<\/section>)/g,
      (_, group) => gallery(group, list, authors));
}

module.exports = { seed, render };
