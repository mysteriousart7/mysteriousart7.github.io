'use strict';

const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const { pages, withMetadata, withCovers, visibleWorks } = require('./page-data.cjs');

function generate(staged) {
  const root = join(__dirname, '..');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const updates = new Map();
  const read = file => staged ? git('show', ':' + file) : readFileSync(join(root, file), 'utf8');
  for (const path of Object.keys(pages)) {
    const file = path === '/' ? 'index.html' : path.slice(1);
    const html = read(file);
    let updated = withMetadata(path, html);
    if (path === '/') {
      const photos = [...visibleWorks(read('photos.html'))].map(({ title, artist, description, image }) =>
        ({ title, artist, description, image: image.startsWith('/') ? '.' + image : image }));
      updated = withCovers(updated, photos);
    }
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
