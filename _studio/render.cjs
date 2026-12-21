'use strict';

const { withMetadata, withCovers, coverPhoto, safeImage, text, portraitForSite } = require('../scripts/page-data.cjs');
const { formatRate } = require('../scripts/rates.cjs');
const { isPlacementMockup } = require('../scripts/placement-mockups.cjs');
const imagePath = path => safeImage(path) ? text(path) : '';

const workDate = work => typeof work.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(work.date) ? work.date : '';

function card(work, index, author) {
  const { width, height } = work;
  const ratio = Math.min(1.7, Math.max(.38, width / height)).toFixed(3);
  const title = text(work.title);
  const caption = text(work.placement);
  const name = text(author);
  const date = workDate(work);
  const stamp = date ? `<time datetime="${date}">${date.replaceAll('-', '.')}</time>` : '';
  const details = (caption ? `<small>${caption}</small>` : '') + stamp;
  const mockup = isPlacementMockup(work) ? 'AI 上身效果图' : '';
  const media = (Array.isArray(work.media) ? work.media : [work]).slice(0, 9)
    .filter(m => safeImage(m.image) && safeImage(m.thumb))
    .map(m => ({ type: m.type === 'video' ? 'video' : 'image', image: m.image, thumb: m.thumb }));
  const hasVideo = media.some(m => m.type === 'video');
  const isSet = media.length > 1 || hasVideo;
  const mediaAttrs = isSet ? ` data-cover-type="${media[0].type}" data-media="${text(JSON.stringify(media))}"` : '';
  const mediaLabel = hasVideo ? (media.length > 1 ? '含视频' : '视频') : (isSet ? '组图' : '');
  const label = [`查看《${title}》${mediaLabel || '原图'}`, mockup, '纹身师' + name, caption, date].filter(Boolean).join('，');
  const srcset = (work.srcset || '').split(',').map(part => {
    const [url, size] = part.trim().split(/\s+/);
    return imagePath(url) && /^\d+w$/.test(size) ? imagePath(url) + ' ' + size : '';
  }).filter(Boolean).join(', ');
  const lazy = index >= 2 && !(work.kind === 'photo' && index < 6 && work.thumb?.startsWith('https://'));
  return `<a class="piece" href="${imagePath(work.image)}" data-work-id="${text(work.id)}" data-artist-id="${text(work.artistId)}"${mediaAttrs} aria-label="${label}" style="--ratio:${ratio}">
    <span class="thumb"><img src="${imagePath(work.thumb) || imagePath(work.image)}"${srcset ? ' srcset="' + srcset + '" sizes="(max-width: 900px) 43vw, min(21vw, 400px)"' : ''}
      width="${Number(width)}" height="${Number(height)}" loading="${lazy ? 'lazy' : 'eager'}"
      decoding="async" alt="${text(work.description)}">
      ${mockup ? '<span class="work-mockup" aria-hidden="true">' + mockup + '</span>' : ''}
      ${mediaLabel ? '<span class="media-kind" aria-hidden="true">' + mediaLabel + '</span>' : ''}
      <svg class="icon" aria-hidden="true"><use href="#icon-view"/></svg></span>
    <span class="work-copy">
      <span class="work-heading"><strong>${title}</strong><span class="work-artist">${name}</span></span>
      ${details ? `<span class="work-details">${details}</span>` : ''}
    </span>
  </a>`;
}

function gallery(group, works, authors) {
  // ISO calendar dates sort without timezone conversion. Keep the existing
  // catalog order for works from the same day and put undated works last.
  const list = works.filter(w => w.kind + 's' === group)
    .sort((a, b) => workDate(b).localeCompare(workDate(a)));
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
  const rate = formatRate(artist.id);
  const portrait = imagePath(portraitForSite(artist));
  const initials = /^[a-z]+$/i.test(artist.name) ? artist.name.slice(0, 2) : [...artist.name].at(-1);
  const details = [artist.englishName, artist.city, artist.specialty].filter(Boolean).map(text).join(' · ');
  const contacts = [artist.instagram && 'Instagram ' + artist.instagram,
    artist.xiaohongshu && '小红书 ' + artist.xiaohongshu].filter(Boolean).map(text).join(' · ');
  const paragraphs = (artist.bio || '').split(/\n+/).filter(Boolean).map(p => '<p>' + text(p) + '</p>').join('');
  const image = portrait
    ? `<div class="artist-visual"><img src="${portrait}" alt="${name}的肖像" width="600" height="600" decoding="async"></div>`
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
      ${rate ? '<div class="artist-rate" data-rate="' + text(artist.id) + '">' + text(rate) + '</div>' : ''}
    </div>
  </article>`;
}

function home(html, works, artists) {
  const photos = works.filter(w => w.kind === 'photo' && w.artistId === 'zhimo')
    .map(work => coverPhoto(work, artists.get(work.artistId).name));
  return withCovers(html, photos);
}

function renderPage(pathname, html, { artists, works }, searchParams = new URLSearchParams()) {
  const path = pathname === '/' ? '/index.html' : pathname;
  if (!html) return null;
  const active = artists.filter(a => a.active !== false);
  const byId = new Map(active.map(a => [a.id, a]));
  const filter = searchParams.get('artist');
  const published = works.filter(w => w.status === 'published' && byId.has(w.artistId) && safeImage(w.image));

  if (path === '/index.html') {
    html = home(html, published, byId);
  } else if (path === '/artist.html') {
    const selected = filter ? active.filter(a => a.id === filter) : active;
    const authors = new Set(published.map(w => w.artistId));
    const content = selected.map(a => profile(a, authors.has(a.id))).join('') || '<p class="prose">暂无公开的纹身师资料</p>';
    const all = filter ? '<a class="all-works" href="/artist.html">全部纹身师</a>' : '';
    html = html.replace(/<div class="artist-list">[\s\S]*?<\/div>(?=\s*(?:<aside class="artist-pricing">|<\/section>))/,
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

module.exports = { renderPage };
