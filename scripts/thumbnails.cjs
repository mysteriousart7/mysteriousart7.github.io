'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const sharp = require('sharp');

const pages = ['photos.html', 'designs.html', 'portfolio.html'];
const {preview, settings} = require('./preview.cjs');
const staged = process.argv.includes('--staged');
const git = (...args) => execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });
const source = path => staged ? git('show', ':' + path) : readFileSync(path);
const tracked = staged && new Set(git('ls-files', '-z', '--', 'assets/previews/').toString().split('\0'));
const thumbnails = new Map();
const updates = new Map();

// Reuse a single, versioned WebP in the category, portfolio and home pages.
async function previews(path) {
  const input = source(path);
  const photo = path.includes('/photos/');
  const hash = createHash('sha256').update(input).update(JSON.stringify(settings(photo))).digest('hex').slice(0, 12);
  const { width, height } = (await sharp(input).metadata()).autoOrient;
  const name = path.replace(/^images\//, '').replace(/\.[^.]+$/, '').replaceAll('/', '-');
  if (!/^[\w-]+$/.test(name)) throw Error('Unsupported artwork filename: ' + path);
  const file = 'assets/previews/' + name + '-' + hash + '.webp';
  if (staged ? !tracked.has(file) : !existsSync(file)) updates.set(file, await preview(input, photo));
  return { src: './' + file, width, height, hash };
}

async function generate() {
  // Process only linked artwork, leaving portraits and empty artist folders alone.
  for (const page of pages) {
    const html = source(page).toString();
    let updated = '', offset = 0, count = 0;
    for (const match of html.matchAll(/(<a\b[^>]*>)([\s\S]*?)<\/a>/gi)) {
      const [card, anchor, body] = match;
      const classes = anchor.match(/\sclass\s*=\s*["']([^"']*)["']/i)?.[1];
      if (!classes?.split(/\s+/).includes('piece')) continue;

      const href = anchor.match(/\shref\s*=\s*["'](?:\.\/)?(images\/[^"'?#]+)["']/i)?.[1];
      const alt = body.match(/<img\b[^>]*?\salt\s*=\s*("[^"]*"|'[^']*')/i)?.[1];
      if (!href || !alt) throw Error('Invalid artwork in ' + page + ': expected a local image link and alt text.');
      const path = decodeURIComponent(href);
      if (path.split('/').includes('..')) throw Error('Invalid image path in ' + page);
      if (!thumbnails.has(path)) thumbnails.set(path, await previews(path));
      const { src, width, height, hash } = thumbnails.get(path);

      const lazy = count++ >= 2;
      const img = '<img src="' + src + '"' +
        ' width="' + width + '" height="' + height + '" loading="' + (lazy ? 'lazy' : 'eager') +
        '" decoding="async" data-version="' + hash + '" alt=' + alt + '>';
      updated += html.slice(offset, match.index) + card
        .replace(/--ratio:\s*[\d.]+/, '--ratio:' + Number((width / height).toFixed(3)))
        .replace(/<img\b[^>]*>/i, () => img);
      offset = match.index + card.length;
    }
    updated += html.slice(offset);
    if (updated !== html) {
      if (staged && readFileSync(page, 'utf8') !== html) {
        throw Error('Unstaged edits in ' + page + '. Run npm run thumbnails and stage the desired changes first.');
      }
      updates.set(page, updated);
    }
  }
  mkdirSync('assets/previews', { recursive: true });
  for (const [file, data] of updates) writeFileSync(file, data);
  if (staged && updates.size) git('add', '--', ...updates.keys());
  if (staged) {
    // Drop only earlier, tracked exports for an artwork we have regenerated.
    // Never touch originals, unrelated files or locally modified previews.
    const active = new Set([...thumbnails.values()].map(item => item.src.slice(2)));
    const stem = file => file.replace(/-[a-f0-9]{12}\.webp$/, '');
    const stems = new Set([...active].map(stem));
    const obsolete = [...tracked].filter(file => !active.has(file) &&
      /-[a-f0-9]{12}\.webp$/.test(file) && stems.has(stem(file)));
    if (obsolete.length) git('rm', '--quiet', '--', ...obsolete);
  }
  console.log(thumbnails.size + ' artworks, ' + updates.size + ' files updated.');
}

generate().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
