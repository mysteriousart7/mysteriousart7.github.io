'use strict';

const http = require('node:http');
const { readFile, open } = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const { seed, render } = require('./public.cjs');
const { InputError, check, openStore, canManage, publicData } = require('./lib/store.cjs');
const { createAuth } = require('./lib/auth.cjs');
const { createMedia, mayRead, maxBytes } = require('./lib/media.cjs');
const { createWorks, mediaVersion } = require('./lib/works.cjs');

const root = path.join(__dirname, '..');
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
};
const staticPaths = new Set(['/style.css', '/script.js', '/cover.js', '/assets/favicon.png', '/assets/fan.png',
  '/assets/wordmark.png', '/assets/leaf.svg', '/assets/brand/front.jpg', '/assets/brand/wechat.jpg', '/robots.txt', '/sitemap.xml']);

async function readBytes(req, limit) {
  const sizeError = '请求内容过大，请缩小文件后重试。';
  check(!(Number(req.headers['content-length']) > limit), 413, sizeError);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= limit, 413, sizeError);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function json(req) {
  check(/^application\/json\b/i.test(req.headers['content-type']), 415, '请输入 JSON 数据。');
  const bytes = await readBytes(req, 65536);
  let input;
  try { input = JSON.parse(bytes.toString()); }
  catch { throw new InputError(400, '无法读取请求数据。'); }
  check(input && typeof input === 'object' && !Array.isArray(input), 400, '数据格式无效。');
  return input;
}

async function readWork(req) {
  const type = req.headers['content-type'] || '';
  if (!/^multipart\/form-data\b/i.test(type)) return { fields: await json(req) };
  const bytes = await readBytes(req, 23 * 1024 * 1024);
  let form;
  try {
    form = await new Response(bytes, { headers: { 'Content-Type': type } }).formData();
  } catch { throw new InputError(400, '无法读取上传内容。'); }
  const fields = Object.create(null), files = Object.create(null);
  for (const [key, value] of form) {
    check(!(key in fields) && !(key in files), 400, '请勿重复提交同一字段。');
    if (typeof value === 'string') {
      check(!/^(?:file|thumb)\d*$/.test(key), 400, '请提交有效的上传文件。');
      fields[key] = value;
    } else {
      check(/^(?:file|(?:file|thumb)[0-8])$/.test(key), 400, '上传文件编号无效。');
      files[key] = value;
    }
  }
  return { fields, files };
}

// iOS and desktop browsers issue byte ranges when loading or seeking a video.
async function streamVideo(req, res, file) {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    let start = 0, end = size - 1;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', mime[path.extname(file)]);
    if (req.headers.range !== undefined) {
      const range = /^bytes=(\d*)-(\d*)$/i.exec(req.headers.range);
      if (range?.[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(end, Number(range[2]));
      } else if (range?.[2]) start = Math.max(0, size - Number(range[2]));
      else start = size;
      if (start > end) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + size });
        return res.end();
      }
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    res.setHeader('Content-Length', end - start + 1);
    if (req.method === 'HEAD') return res.end();
    await pipeline(handle.createReadStream({ start, end }), res);
  } finally { await handle.close(); }
}

function covers(data) {
  const { works, artists } = publicData(data);
  const photos = works.filter(w => w.kind === 'photo');
  const first = photos.findIndex(w => w.id === 'seed-1C2F4BEC');
  if (first > 0) photos.unshift(photos.splice(first, 1)[0]);
  return photos.slice(0, 4).map(({ type, image, thumb, srcset, title, artistId }) =>
    ({ image: type === 'video' ? thumb : image, thumb, srcset, title, author: artists.find(a => a.id === artistId).name }));
}

function createServer({ dataDir = process.env.STUDIO_DATA_DIR || path.join(root, '.studio-data') } = {}) {
  const store = openStore(dataDir, seed);
  const auth = createAuth(store);
  const works = createWorks(store, auth, createMedia(dataDir));

  async function api(req, res, url) {
    const route = req.method + ' ' + url;
    if (route === 'GET /api/session') {
      return { user: auth.current(req), covers: covers(store.data) };
    }
    if (route === 'POST /api/login') return auth.login(req, res, await json(req));
    if (route === 'POST /api/logout') return auth.logout(req, res);

    const user = auth.requireUser(req);
    if (route === 'GET /api/studio') {
      return {
        user, artists: store.data.artists.filter(a => canManage(user, a.id)),
        works: store.data.works.filter(w => canManage(user, w.artistId)).map(w => ({ ...w, mediaVersion: mediaVersion(w) }))
      };
    }
    if (route === 'POST /api/password') return auth.changePassword(req, res, await json(req));
    if (route === 'POST /api/artists') return auth.addArtist(req, await json(req));
    const role = route.match(/^PATCH \/api\/artists\/([\w-]+)\/role$/);
    if (role) return auth.setRole(req, role[1], await json(req));
    const artist = route.match(/^PATCH \/api\/artists\/([\w-]+)$/);
    if (artist) return auth.editArtist(req, artist[1], await json(req));
    const avatar = route.match(/^POST \/api\/artists\/([\w-]+)\/avatar$/);
    if (avatar) return works.saveAvatar(req, avatar[1], await readBytes(req, maxBytes));
    const work = route.match(/^PATCH \/api\/works\/([\w-]+)$/);
    if (work || route === 'POST /api/works') {
      const { fields, files } = await readWork(req);
      return works.saveWork(req, work?.[1], fields, files);
    }
    throw new InputError(404, '未找到此操作。');
  }

  async function handle(req, res) {
    const host = req.headers.host;
    const port = req.socket.localPort;
    check(host === '127.0.0.1:' + port || host === 'localhost:' + port, 403, '仅限本机访问。');
    const base = 'http://' + host;
    const url = new URL(req.url, base);
    check(url.origin === base, 403, '地址无效。');
    // Older FAQ previews still refer to the original logo URL.
    const pathname = url.pathname === '/images/front.jpg' ? '/assets/brand/front.jpg' : url.pathname;
    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    if (!readOnly) check(req.headers.origin === base, 403, '仅允许来自本机工作台的修改。');
    if (pathname.startsWith('/api/')) {
      const data = await api(req, res, pathname);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify(data));
    }
    check(readOnly, 405, '请求方式不支持。');
    let file;
    if (['/admin', '/admin/', '/admin/login'].includes(pathname)) {
      file = path.join(__dirname, 'ui', 'index.html');
    } else if (/^\/admin\/[a-zA-Z0-9_-]+\.(js|css)$/.test(pathname)) {
      file = path.join(__dirname, 'ui', path.basename(pathname));
    } else if (staticPaths.has(pathname)) {
      file = path.join(root, pathname);
    } else if (/^\/media\/[\da-f-]{36}\/full\.(mp4|webm)$/.test(pathname)) {
      check(mayRead(store.data, auth.current(req), pathname), 404, '视频不存在。');
      return streamVideo(req, res, path.join(dataDir, pathname));
    } else if (/^\/(images\/[\w-]+(?:\/photos|\/designs)?|assets\/previews|media\/[\da-f-]{36})\/[\w-]+\.(jpeg|jpg|webp|png)$/i.test(pathname)) {
      check(mayRead(store.data, auth.current(req), pathname), 404, '图片不存在。');
      file = path.join(pathname.startsWith('/media/') ? dataDir : root, pathname);
    } else {
      const html = render(pathname, publicData(store.data), url.searchParams);
      check(html, 404, '页面不存在。');
      res.setHeader('Content-Type', mime['.html']);
      return res.end(html);
    }
    const bytes = await readFile(file);
    res.setHeader('Content-Type', mime[path.extname(file).toLowerCase()]);
    res.end(bytes);
  }

  return http.createServer({ requestTimeout: 60000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://dpnehieoqdnxeaqdmrqp.supabase.co/storage/v1/object/; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    handle(req, res).catch(error => {
      if (res.destroyed || res.headersSent) return res.destroy();
      const status = error instanceof InputError ? error.status : error.code === 'ENOENT' ? 404 : 500;
      if (status === 500) console.error(error);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: error instanceof InputError ? error.message :
        status === 404 ? '页面不存在。' : '本地服务暂时无法完成此请求。' }));
    });
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(Number(process.env.PORT || 3001), '127.0.0.1', () => {
    console.log('本地纹身师工作台  http://127.0.0.1:' + server.address().port + '/admin/');
  });
}

module.exports = { createServer };
