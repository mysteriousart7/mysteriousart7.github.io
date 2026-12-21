'use strict';

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { seed, render } = require('../_studio/public.cjs');
const { createHash } = require('node:crypto');
const { coverPhoto, withCovers, safeImage, refreshStaticPreviews, portraitForSite } = require('./page-data.cjs');
const coverCatalog = require('./cover-catalog.cjs');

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
const local = catalog.works.filter(w => w.kind === 'photo' && w.artistId === 'zhimo')
  .map(w => coverPhoto(w, catalog.artists.find(a => a.id === w.artistId).name));
const images = new Set(catalog.works.flatMap(work => [work.image, work.thumb]));
for (const file of images) {
  if (!/^\/(images|assets\/previews)\/[\w/-]+\.(?:png|jpg|jpeg|webp)$/i.test(file)) throw Error('无法识别的公开图片路径。');
  copy(file.slice(1));
}
for (const file of ['CNAME','robots.txt','sitemap.xml','style.css','script.js','assets/brand/front.jpg',
  'assets/favicon.png','assets/fan.png','assets/leaf.svg','assets/wordmark.png','assets/brand/wechat.jpg']) copy(file);
copy('_studio/ui/style.css', 'admin/style.css');

const options = {
  absWorkingDir: root, bundle:true, platform:'browser', minify:true, target:'es2020',
  define: {
    __SUPABASE_URL__: JSON.stringify(url),
    __SUPABASE_PUBLISHABLE_KEY__: JSON.stringify(key)
  }
};
const staticPreviews = catalog.works.map(({id, image, thumb}) => ({id, image, thumb}));
esbuild.buildSync({...options, entryPoints:['_studio/ui/app.js'], outfile:'dist/admin/app.js',format:'esm',
  define:{...options.define, __STATIC_PREVIEWS__: JSON.stringify(staticPreviews)}});

const fingerprint = content => createHash('sha256').update(content).digest('hex').slice(0, 12);
const admin = fs.readFileSync(path.join(root, '_studio/ui/index.html'), 'utf8');
const version = fingerprint(fs.readFileSync(path.join(dir, 'admin/app.js')));
const cssVersion = fingerprint(fs.readFileSync(path.join(dir, 'admin/style.css')));
fs.writeFileSync(path.join(dir, 'admin/index.html'), admin
  .replace('/admin/app.js"', '/admin/app.js?v=' + version + '"')
  .replace('/admin/style.css"', '/admin/style.css?v=' + cssVersion + '"'));

copy('faq.html');

async function buildHome() {
  const endpoint = url + '/functions/v1/studio/covers';
  let photos = local;
  // Local builds can run offline. Publishing must start with the live roster.
  if (process.argv.includes('--live')) {
    const response = await fetch(endpoint, {signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('无法获取当前已发布的封面清单。');
    photos = coverCatalog((await response.json()).photos, local, endpoint);
  }
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const html = withCovers(source, photos);
  const data = html.match(/<script type="application\/json" id="home-photos">.*?<\/script>/s)?.[0];
  const entry = '<script defer src="./cover.js"></script>';
  if (!data || !html.includes(entry)) throw Error('找不到首页封面入口。');
  const code = esbuild.buildSync({...options, entryPoints:['cover.js'], format:'iife', write:false,
    define: {
      __COVERS_URL__: JSON.stringify(endpoint), __COVER_VERSION__: JSON.stringify(fingerprint(data)),
      __STATIC_COVERS__: JSON.stringify(local.map(({id, image, small}) => ({id, image, small})))
    }
  }).outputFiles[0].text;
  const result = html.replace(data, '').replace(entry, '')
    .replace(/<meta name="viewport"[^>]+>/, tag => tag + '\n  ' + data + '\n  <script>' + code + '</script>');
  if (!result.includes(data) || result.indexOf(data) > result.indexOf('rel="stylesheet"')) {
    throw Error('首页封面需要在样式表之前加载。');
  }
  fs.writeFileSync(path.join(dir, 'index.html'), result);
  console.log('静态网站已构建到 dist/，首页实拍封面数', photos.length);
}
Promise.all([buildHome(), buildGallery()]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

// Keep the gallery snapshot limited to the public fields used by the templates.
// /public signs images for the editor. /gallery returns stable, revocable URLs.
async function buildGallery() {
  const live = process.argv.includes('--live');
  let data = catalog;
  if (live) {
    const response = await fetch(url + '/functions/v1/studio/gallery', {signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('无法获取当前已发布的作品和纹身师。');
    data = await response.json();
    refreshStaticPreviews(data.works, catalog.works);
  }
  for (const artist of catalog.artists) {
    if (artist.avatar && data.artists.some(a => a.id === artist.id && portraitForSite(a) === artist.avatar)) {
      if (!/^\/images\/[\w-]+\/[\w-]+\.(?:png|webp|jpe?g)$/.test(artist.avatar)) throw Error('肖像路径不正确。');
      copy(artist.avatar.slice(1));
    }
  }
  const pick = (obj, keys) => Object.fromEntries(keys.map(k => [k, obj[k]]));
  const artists = data.artists.map(a => pick(a, ['englishName','bio','city','specialty','instagram','xiaohongshu','avatar','available','id','name']));
  const works = data.works.map(w => {
    const work = pick(w, ['title','description','placement','style','color','size','date','type','image','thumb','srcset','width','height','id','artistId','kind','status']);
    if (Array.isArray(w.media)) {
      work.media = w.media.map(m => pick(m, ['type','image','thumb','width','height']));
      if (!work.media.length || work.media.length > 9 || work.media[0].image !== work.image ||
        work.media.some(m => !['image','video'].includes(m.type) || !safeImage(m.image) || !safeImage(m.thumb))) {
        throw Error('作品媒体清单无效，已停止发布。');
      }
    }
    return work;
  });
  const serialized = JSON.stringify({artists, works});
  if (/storage:|\/storage\/v1\/object\/|[?&]token=/i.test(serialized) ||
      artists.some(a => a.avatar && !safeImage(a.avatar)) ||
      works.some(w => w.status !== 'published' || !safeImage(w.image) || !safeImage(w.thumb) ||
        !artists.some(a => a.id === w.artistId))) throw Error('无法验证公开图片或作品状态。');
  esbuild.buildSync({...options, entryPoints:['_studio/cloud-public.js'], outfile:'dist/catalog.js',format:'iife',
    define:{...options.define, __PUBLIC_CATALOG__:serialized, __CATALOG_VERSION__: JSON.stringify(fingerprint(serialized))}});
  const version = fingerprint(fs.readFileSync(path.join(dir, 'catalog.js')));
  for (const name of ['artist','photos','designs','portfolio']) {
    const source = render('/' + name + '.html', {artists, works});
    const connected = source.includes(url + '/functions/v1/studio/gallery/')
      ? source.replace('<link rel="stylesheet"', '<link rel="preconnect" href="' + url + '">\n  <link rel="stylesheet"')
      : source;
    const html = connected.replace('<script defer src="./script.js',
      '<script defer src="./catalog.js?v=' + version + '"></script>\n  <script defer src="./script.js');
    if (html === connected) throw Error('未找到脚本入口 ' + name);
    fs.writeFileSync(path.join(dir, name + '.html'), html);
  }
  console.log('作品页面已预先排版', works.length, '件作品，', artists.length, '位纹身师');
}
