'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { renderPage } = require('./render.cjs');

// Use the existing site as the layout, not as the database after initialization.
const templates = new Map(['index', 'artist', 'photos', 'designs', 'portfolio', 'faq'].map(name =>
  ['/' + name + '.html', readFileSync(join(__dirname, '..', name + '.html'), 'utf8')]));
const cards = html => [...html.matchAll(/<a class="piece" href="\.([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g)];

function seed() {
  const page = templates.get('/artist.html');
  const artists = [...page.matchAll(/<article class="artist-card" id="artist-([\w-]+)">([\s\S]*?)<\/article>/g)]
    .map(([, id, card]) => ({
      id, name: card.match(/<h2>([^<]+)<\/h2>/)[1],
      role: id === 'yuqi' ? 'admin' : 'artist', username: '', active: true,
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
    const title = card.match(/<strong>([^<]+)<\/strong>/)[1];
    const placement = card.match(/<small>(.*?)<\/small>/)[1];
    const date = card.match(/<time datetime="(\d{4}-\d{2}-\d{2})"/)?.[1] || '';
    const [, thumb, srcset] = card.match(/<img src="\.([^"]+)" srcset="([^"]+)"/);
    const [, width, height] = card.match(/width="(\d+)" height="(\d+)"/);
    return {
      id, artistId,
      title, description: card.match(/alt="([^"]*)"/)[1], kind, placement,
      style: '', color: '', size: '', date, featured: false, consent: false, status: 'published',
      image, thumb, srcset: srcset.replaceAll('./assets/', '/assets/'),
      width: Number(width), height: Number(height), createdAt: timestamp, updatedAt: timestamp
    };
  });
  return { artists, works };
}

function render(pathname, data, searchParams) {
  const page = templates.get(pathname === '/' ? '/index.html' : pathname);
  return page ? renderPage(pathname, page, data, searchParams) : null;
}

module.exports = { seed, render, renderPage };
