'use strict';

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { seed } = require('../_studio/public.cjs');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'dist');
const marker = path.join(dir, '.ma-tattoo-build');
const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key } = process.env;
if (url !== 'https://dpnehieoqdnxeaqdmrqp.supabase.co' || !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key || '')) {
  throw Error('需要 web 项目地址和公开的 publishable key。');
}
if (fs.existsSync(dir)) {
  if (fs.lstatSync(dir).isSymbolicLink() || !fs.existsSync(marker)) throw Error('无法确认 dist 是上次构建的目录，请先检查内容。');
  fs.rmSync(dir, {recursive:true});
}
fs.mkdirSync(path.join(dir, 'admin'), { recursive:true });
fs.writeFileSync(marker, '');
fs.writeFileSync(path.join(dir, '.nojekyll'), '');

function copy(input, output = input) {
  const to = path.join(dir, output);
  fs.mkdirSync(path.dirname(to), {recursive:true});
  fs.copyFileSync(path.join(root, input), to);
}

// Use an explicit allowlist. Unpublished work may be present in images/ and
// .studio-data; never copy entire workspace directories into a public build.
const catalog = seed();
const images = new Set();
for (const artist of catalog.artists) if (artist.avatar) images.add(artist.avatar);
for (const work of catalog.works) {
  images.add(work.image);
  images.add(work.thumb);
  for (const part of work.srcset.split(',')) images.add(part.trim().split(/\s+/)[0]);
}
for (const file of images) {
  if (!/^\/(images|assets\/previews)\/[\w/-]+\.(?:png|jpg|jpeg|webp)$/i.test(file)) throw Error('无法识别的公开图片路径。');
  copy(file.slice(1));
}
for (const file of ['CNAME','robots.txt','sitemap.xml','style.css','script.js','assets/brand/front.jpg',
  'assets/favicon.png','assets/fan.png','assets/leaf.svg','assets/wordmark.png']) copy(file);
for (const file of ['index.html','style.css']) copy('_studio/ui/' + file, 'admin/' + file);

const options = {
  absWorkingDir: root, bundle:true, platform:'browser', minify:true, target:'es2020',
  define: {
    __SUPABASE_URL__: JSON.stringify(url),
    __SUPABASE_PUBLISHABLE_KEY__: JSON.stringify(key)
  }
};
esbuild.buildSync({...options, entryPoints:['_studio/ui/app.js'], outfile:'dist/admin/app.js',format:'esm'});
esbuild.buildSync({...options, entryPoints:['_studio/cloud-public.js'], outfile:'dist/catalog.js',format:'iife'});

for (const name of ['index','artist','photos','designs','portfolio','faq']) {
  const source = fs.readFileSync(path.join(root, name + '.html'), 'utf8');
  const html = name === 'faq' ? source : source.replace('<script defer src="./script.js',
    '<script defer src="./catalog.js"></script>\n  <script defer src="./script.js');
  if (name !== 'faq' && html === source) throw Error('未找到脚本入口 ' + name);
  fs.writeFileSync(path.join(dir, name + '.html'), html);
}
console.log('静态网站已构建到 dist/，包含六个公开页面和纹身师工作台。');
