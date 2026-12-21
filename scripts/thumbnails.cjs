'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const sharp = require('sharp');

const pages = ['photos.html', 'designs.html', 'portfolio.html'];
const widths = [320, 480, 640];
const webp = { quality: 76, effort: 5 };
const staged = process.argv.includes('--staged');
const git = (...args) => execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });
const source = path => staged ? git('show', ':' + path) : readFileSync(path);
const tracked = staged && new Set(git('ls-files', '-z', '--', 'assets/previews/').toString().split('\0'));
const thumbnails = new Map();
const updates = new Map();

// A changed source gets fresh URLs. Identical images across pages share one set.
async function previews(path) {
  const input = source(path);
  const hash = createHash('sha256').update(input).update(JSON.stringify(webp)).digest('hex').slice(0, 12);
  const meta = await sharp(input).metadata();
  const { width, height } = meta.autoOrient;
  // Keep the larger home covers out of the gallery's responsive srcset.
  if (path.includes('/photos/')) {
    for (const [label, w, h, quality] of [['sm', 900, 1440, 80], ['lg', 1600, 2400, 83]]) {
      const file = 'assets/previews/' + hash + '-hero-' + label + '.webp';
      if (staged ? !tracked.has(file) : !existsSync(file)) {
        const data = await sharp(input).autoOrient().resize({
          width: w, height: h, fit: 'inside', withoutEnlargement: true
        }).webp({quality, effort: 5}).toBuffer();
        updates.set(file, data);
      }
    }
  }
  const variants = [];
  for (const w of new Set(widths.map(size => Math.min(size, width)))) {
    const file = 'assets/previews/' + hash + '-' + w + '.webp';
    if (staged ? !tracked.has(file) : !existsSync(file)) {
      const data = await sharp(input).autoOrient().resize({ width: w }).webp(webp).toBuffer();
      updates.set(file, data);
    }
    variants.push({ url: './' + file, w });
  }
  const srcset = variants.map(v => v.url + ' ' + v.w + 'w').join(', ');
  return { src: variants[0].url, srcset, width, height, hash };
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
      const { src, srcset, width, height, hash } = thumbnails.get(path);

      const lazy = count++ >= 2;
      const sizes = (lazy ? 'auto, ' : '') + '(max-width: 900px) 43vw, min(21vw, 400px)';
      const img = '<img src="' + src + '" srcset="' + srcset + '" sizes="' + sizes + '"' +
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
  console.log(thumbnails.size + ' artworks, ' + updates.size + ' files updated.');
}

generate().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
