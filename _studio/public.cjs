'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { withMetadata } = require('../scripts/metadata.cjs');

// Use the existing site as the layout, not as the database after initialization.
const templates = new Map(['index', 'artist', 'photos', 'designs', 'portfolio', 'faq'].map(name =>
  ['/' + name + '.html', readFileSync(join(__dirname, '..', name + '.html'), 'utf8')]));
const cards = html => [...html.matchAll(/<a class="piece" href="\.([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g)];
const text = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const local = path => /^\/(?!\/)[^\s\\,"'<>]+$/.test(path) ? text(path) : '';

function seed() {
  const page = templates.get('/artist.html');
  const artists = [...page.matchAll(/<article class="artist-card" id="artist-([\w-]+)">([\s\S]*?)<\/article>/g)]
    .map(([, id, card]) => ({
      id, name: card.match(/<h2>([^<]+)<\/h2>/)[1],
      role: id === 'zhimo' ? 'admin' : 'artist', email: '', active: true,
      avatar: card.match(/<img src="\.([^"]+)"/)?.[1] || '',
      bio: [...card.matchAll(/<p>(.*?)<\/p>/g)].map(m => m[1]).join('\n\n'),
      englishName: '', city: '', specialty: '', instagram: '', xiaohongshu: '', available: true
    }));
  // The initial administrator is independent of the public roster's display order.
  const owner = artists.find(a => a.role === 'admin');
  if (!owner) throw Error('Missing studio owner');
  const workIds = new Set();
  const timestamp = new Date().toISOString();
  const works = cards(templates.get('/portfolio.html')).map(([, image, attrs, card]) => {
    const [, artistId, kind] = image.match(/^\/images\/([\w-]+)\/(photo|design)s\//) || [];
    const id = attrs.match(/data-work-id="([\w-]+)"/)?.[1];
    if (!id || workIds.has(id) || !artists.some(a => a.id === artistId)) throw Error('Invalid artwork: ' + image);
    workIds.add(id);
    const [, title, placement, theme] = card.match(/<strong>([^<]+)<\/strong><small>(.*?) · (.*?)<\/small>/);
    const [, thumb, srcset] = card.match(/<img src="\.([^"]+)" srcset="([^"]+)"/);
    const [, width, height] = card.match(/width="(\d+)" height="(\d+)"/);
    return {
      id, artistId,
      title, description: card.match(/alt="([^"]*)"/)[1], kind, placement, theme,
      style: '', color: '', size: '', date: '', featured: false, consent: false, status: 'published',
      image, thumb, srcset: srcset.replaceAll('./assets/', '/assets/'),
      width: Number(width), height: Number(height), createdAt: timestamp, updatedAt: timestamp
    };
  });
  return { artists: [owner, ...artists.filter(a => a !== owner)], works };
}

function card(work, index, author) {
  const { width, height } = work;
  const ratio = Math.min(1.7, Math.max(.38, width / height)).toFixed(3);
  const title = text(work.title);
  const caption = [work.placement, work.theme].filter(Boolean).map(text).join(' · ');
  const name = text(author);
  const srcset = (work.srcset || '').split(',').map(part => {
    const [url, size] = part.trim().split(/\s+/);
    return local(url) && /^\d+w$/.test(size) ? local(url) + ' ' + size : '';
  }).filter(Boolean).join(', ');
  const lazy = index >= 2;
  return `<a class="piece" href="${local(work.image)}" data-artist-id="${text(work.artistId)}" aria-label="查看《${title}》原图，纹身师${name}" style="--ratio:${ratio}">
    <span class="thumb"><img src="${local(work.thumb)}" srcset="${srcset}"
      sizes="${lazy ? 'auto, ' : ''}(max-width: 900px) 43vw, min(21vw, 400px)"
      width="${Number(width)}" height="${Number(height)}" loading="${lazy ? 'lazy' : 'eager'}"
      decoding="async" alt="${text(work.description)}"></span>
    <span class="work-copy"><span><strong>${title}</strong><small>${caption}</small><span class="work-artist">纹身师 · ${name}</span></span>
      <svg class="icon" aria-hidden="true"><use href="#icon-view"/></svg></span>
  </a>`;
}

function gallery(group, works, authors) {
  const list = works.filter(w => w.kind + 's' === group);
  const columns = group === 'photos' ? 4 : 5;
  let rows = '';
  for (let i = 0; i < list.length; i += columns) {
    const row = list.slice(i, i + columns);
    const body = row.map((w, j) => card(w, i + j, authors.get(w.artistId).name)).join('\n');
    // Maintain normal card sizes on a partially filled last row.
    rows += `<div class="gallery-row" style="width:${100 * row.length / columns}%">${body}</div>`;
  }
  return `<div class="gallery ${group}">${rows || '<p class="prose">暂无公开作品</p>'}</div>`;
}

function profile(artist, hasWork) {
  const name = text(artist.name);
  const portrait = local(artist.avatar);
  const initials = /^[a-z]+$/i.test(artist.name) ? artist.name.slice(0, 2) : [...artist.name].at(-1);
  const details = [artist.englishName, artist.city, artist.specialty].filter(Boolean).map(text).join(' · ');
  const contacts = [artist.instagram && 'Instagram ' + artist.instagram,
    artist.xiaohongshu && '小红书 ' + artist.xiaohongshu].filter(Boolean).map(text).join(' · ');
  const paragraphs = (artist.bio || '').split(/\n+/).filter(Boolean).map(p => '<p>' + text(p) + '</p>').join('');
  const image = portrait
    ? `<div class="artist-visual"><img src="${portrait}" alt="${name}的肖像" width="600" height="600"></div>`
    : `<div class="artist-visual monogram" aria-hidden="true"><span>${text(initials)}</span></div>`;
  const link = hasWork
    ? `<a class="artist-works" href="/portfolio.html?artist=${encodeURIComponent(artist.id)}" aria-label="查看${name}的作品">查看作品<span aria-hidden="true">→</span></a>` : '';
  return `<article class="artist-card" id="artist-${text(artist.id)}">
    ${image}
    <div class="artist-text">
      <div class="artist-name"><h2>${name}</h2>${link}</div>
      <div class="prose">
        ${details ? '<p>' + details + '</p>' : ''}
        ${paragraphs || (!details ? '<p class="profile-placeholder">个人简介待补充</p>' : '')}
        ${contacts ? '<p>' + contacts + '</p>' : ''}
        ${artist.available ? '' : '<p>暂停预约</p>'}
      </div>
    </div>
  </article>`;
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
  const published = works.filter(w => w.status === 'published' && byId.has(w.artistId));

  if (path === '/index.html') {
    html = home(html, published, byId);
  } else if (path === '/artist.html') {
    const selected = filter ? active.filter(a => a.id === filter) : active;
    const authors = new Set(published.map(w => w.artistId));
    const content = selected.map(a => profile(a, authors.has(a.id))).join('') || '<p class="prose">暂无公开的纹身师资料</p>';
    const all = filter ? '<a class="all-works" href="/artist.html">全部纹身师</a>' : '';
    html = html.replace(/<div class="artist-list">[\s\S]*?<\/div>(?=\s*<\/section>)/,
      () => `<div class="artist-list">${content}</div>`)
      .replace('</h1>', () => '</h1>' + all);
  } else if (path !== '/faq.html') {
    const list = filter ? published.filter(w => w.artistId === filter) : published;
    const authors = new Set(published.filter(w => path === '/portfolio.html' || path === '/' + w.kind + 's.html').map(w => w.artistId));
    const shown = active.filter(a => authors.has(a.id) || a.id === filter);
    const selector = shown.length > 1 || filter ?
      `<nav class="wrap artist-filter" aria-label="按纹身师浏览">
        <a href="${path}"${!filter ? ' aria-current="page"' : ''}>全部纹身师</a>
        ${shown.map(a => `<a href="${path}?artist=${encodeURIComponent(a.id)}"${filter === a.id ? ' aria-current="page"' : ''}>${text(a.name)}</a>`).join('')}
      </nav>` : '';
    html = html.replace('<main id="content">', () => '<main id="content">' + selector)
      .replace(/<div class="gallery (photos|designs)">[\s\S]*?<\/div>(?=\s*<\/div>\s*<\/section>)/g,
        (_, group) => gallery(group, list, byId));
  }
  // Rebuild metadata from only the public content actually present on this page.
  return withMetadata(path, html);
}

module.exports = { seed, render };
