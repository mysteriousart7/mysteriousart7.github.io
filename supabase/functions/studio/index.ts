import { createClient, type Session } from 'npm:@supabase/supabase-js@2.99.0';
import {
  type Account, type Artist, type Fields, type Work, InputError, admin, authorize, check,
  editProfile, editWork, isOwner, passwordOf, profileView, text, usernameOf, validateRole, workView,
} from './model.ts';
import { type CoverRow, coverView, galleryView, media } from './media.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
// Never sign an artist into the shared service client. Each login has its own Auth client.
const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options);
const authClient = () => createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, options).auth;
const files = media(db);
const email = (username: string) => username + '@artists.ma-tattoo.com';
const accountColumns = 'artist_id,username,role';
const invalid = '用户名或密码错误，或账号已停用。';
const maxUpload = 23 * 1024 * 1024;

function read<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw error;
  return data;
}

async function body(req: Request): Promise<Fields> {
  const type = req.headers.get('content-type') || '';
  if (type.startsWith('multipart/form-data')) {
    check(req.body, 400, '作品表单为空。');
    let bytes = 0;
    const limited = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        check(bytes <= maxUpload, 413, '上传文件过大。');
        controller.enqueue(chunk);
      },
    }));
    const form = await new Response(limited, { headers: { 'content-type': type } }).formData().catch(() => null);
    check(bytes <= maxUpload, 413, '上传文件过大。');
    check(form, 400, '作品表单格式错误。');
    const fields: Fields = Object.create(null);
    for (const [key, value] of form) {
      check(!(key in fields), 400, '请勿重复提交同一字段。');
      fields[key] = value;
    }
    return fields;
  }
  check(type.startsWith('application/json'), 415, '请使用 JSON 或作品表单。');
  const input = await req.json().catch(() => null);
  check(input && typeof input === 'object' && !Array.isArray(input), 400, '提交格式错误。');
  return input;
}

async function artistById(id: string): Promise<Artist> {
  const row = read(await db.from('studio_artists').select('*').eq('id', id).maybeSingle());
  check(row, 404, '未找到纹身师。');
  return row;
}

// Auth alone never grants access. Resolve the immutable Auth ID on every private request.
async function identity(uid: string) {
  const account: Account | null = read(await db.from('studio_accounts').select(accountColumns)
    .eq('user_id', uid).maybeSingle());
  check(account, 401, invalid);
  const artist = await artistById(account.artist_id);
  check(artist.active, 401, invalid);
  return { account, artist };
}

async function sessionView(artist: Artist, account: Account, session: Session) {
  const user = profileView(artist, account);
  await files.sign([user]);
  const { access_token, refresh_token } = session;
  return { user, session: { access_token, refresh_token } };
}

async function login(input: Fields) {
  const username = usernameOf(input.username);
  const { data, error } = await authClient().signInWithPassword({ email: email(username), password: passwordOf(input) });
  check(error?.status !== 429, 429, '登录尝试过多，请稍后再试。');
  check(data.session && data.user, 401, invalid);
  const { account, artist } = await identity(data.user.id);
  check(account.username === username, 401, invalid);
  return await sessionView(artist, account, data.session);
}

async function changePassword(input: Fields, uid: string, account: Account, artist: Artist) {
  const password = passwordOf(input);
  const auth = authClient();
  const currentPassword = passwordOf({ password: input.currentPassword });
  const result = await auth.signInWithPassword({ email: email(account.username), password: currentPassword });
  check(result.error?.status !== 429, 429, '尝试次数过多，请稍后再试。');
  check(result.data.user?.id === uid && result.data.session, 400, '当前密码不正确。');
  const { error } = await auth.updateUser({ password });
  check(!error, 400, '修改失败，请使用符合要求且与旧密码不同的新密码。');
  const { data } = await auth.getSession();
  check(data.session, 401, '密码已更新，请重新登录。');
  return await sessionView(artist, account, data.session);
}

async function catalog(actor?: Account, stableLinks = false) {
  let profiles = db.from('studio_artists').select('*');
  let worksQuery = db.from('studio_works').select('*').order('sort_order').order('id');
  let identities = db.from('studio_accounts').select(accountColumns);
  if (!actor) {
    profiles = profiles.eq('active', true);
    worksQuery = worksQuery.eq('status', 'published');
  } else if (!admin(actor)) {
    profiles = profiles.eq('id', actor.artist_id);
    worksQuery = worksQuery.eq('artist_id', actor.artist_id);
    identities = identities.eq('artist_id', actor.artist_id);
  }
  const [a, w, u] = await Promise.all([profiles, worksQuery, actor ? identities : null]);
  const rows: Artist[] = read(a) ?? [];
  const accounts: Account[] = u ? read(u) ?? [] : [];
  const ids = new Set(rows.map(row => row.id));
  const artists = rows.map(row => profileView(row, actor ? accounts.find(x => x.artist_id === row.id) ?? null : undefined));
  const entries: Work[] = read(w) ?? [];
  const works = entries.filter(row => ids.has(row.artist_id)).map(row => workView(row, !!actor));
  if (!actor && stableLinks) return galleryView(artists, works, url);
  await files.sign([...artists, ...works]);
  if (!actor) return { artists, works };
  const user = artists.find(a => a.id === actor.artist_id);
  check(user?.active, 401, invalid);
  return { user, artists, works };
}

// Query both visibility conditions together, even for direct, cold image requests.
function publishedWorks() {
  return db.from('studio_works')
    .select('id,artist_id,kind,status,content,artist:studio_artists!inner(id,name,active)')
    .eq('status', 'published').eq('artist.active', true);
}

async function coverRows(id?: string): Promise<CoverRow[]> {
  const query = publishedWorks().eq('kind', 'photo').eq('artist_id', 'zhimo');
  const rows = id ? query.eq('id', id) : query.order('sort_order').order('id');
  return read(await rows.returns<CoverRow[]>()) ?? [];
}

async function addArtist(input: Fields) {
  const username = usernameOf(input.username);
  const password = passwordOf(input);
  const bind = 'artistId' in input;
  const id = bind ? text(input.artistId, 64) : crypto.randomUUID();
  check(!('role' in input) && id !== 'yuqi', 403, '不能创建管理员或更改管理员身份。');
  check(username !== 'admin' && username !== 'yuqi' &&
    (!['zhimo', 'uu', 'muheng'].includes(username) || username === id), 409, '用户名已预留。');
  const name = bind ? '' : text(input.name, 50);
  check(bind || name, 400, '请填写纹身师姓名。');
  const existing = bind ? await artistById(id) : null;
  check(!existing || existing.active, 409, '请先启用此纹身师。');
  if (!bind) {
    const names = read(await db.from('studio_artists').select('name')) ?? [];
    check(!names.some(row => row.name.toLowerCase() === name.toLowerCase()), 409, '此艺名已有档案，请为原档案开通登录。');
  }
  const bound = read(await db.from('studio_accounts').select('artist_id').eq('artist_id', id).maybeSingle());
  check(!bound, 409, '该纹身师已有账号。');
  const authId = crypto.randomUUID();
  const { data, error } = await db.auth.admin.createUser({
    id: authId, email: email(username), password, email_confirm: true,
  });
  check(!error && data.user?.id === authId, 409, '无法创建账号，请检查用户名是否已使用及密码是否符合要求。');
  const link = { artist_id: id, username, role: 'artist' };
  let created = false;
  let row: Artist | null;
  try {
    row = existing ?? read(await db.from('studio_artists').insert({
      id, name, active: true, profile: { bio: '', englishName: '', city: '', specialty: '', instagram: '', xiaohongshu: '', available: true, avatar: '' },
    }).select().single());
    check(row, 409, '档案创建失败，请重试。');
    created = !existing;
    read(await db.from('studio_accounts').insert({ ...link, user_id: authId }));
  } catch (error) {
    // Roll back only records created by this request, never a pre-existing public profile.
    const rollback = await Promise.allSettled([
      db.auth.admin.deleteUser(authId),
      ...(created ? [db.from('studio_artists').delete().eq('id', id)] : []),
    ]);
    if (rollback.some(r => r.status === 'rejected' || r.value.error)) console.error('账号创建回滚失败，请检查未绑定账号。');
    throw error;
  }
  const artist = profileView(row, link);
  await files.sign([artist]);
  return { artist };
}

async function setRole(req: Request, id: string, actor: Account) {
  check(isOwner(actor), 403, '只有店主能设置管理员。');
  const role = validateRole(actor, await artistById(id), await body(req));
  const changed = read(await db.from('studio_accounts').update({ role })
    .eq('artist_id', id).neq('artist_id', 'yuqi').select('artist_id').maybeSingle());
  check(changed, 409, '请先为这位纹身师开通登录。');
  return { ok: true };
}

async function saveProfile(req: Request, id: string, actor: Account, avatar: boolean) {
  authorize(actor, id);
  const old = await artistById(id);
  const linked: Account | null = read(await db.from('studio_accounts').select(accountColumns).eq('artist_id', id).maybeSingle());
  const patch = editProfile(old, avatar ? {} : await body(req), actor);
  check(old.active === patch.active || linked?.role !== 'admin', 403, '不能停用管理员，请先由店主撤销管理员权限。');
  const uploaded = avatar ? await files.avatar(await req.blob()) : null;
  if (uploaded) patch.profile.avatar = uploaded;
  let row: Artist | null;
  try {
    row = read(await db.from('studio_artists').update({ ...patch, version: old.version + 1 })
      .eq('id', id).eq('version', old.version).select().maybeSingle());
    check(row, 409, '资料刚刚发生变化，请刷新后重试。');
  } catch (error) {
    if (uploaded) await files.remove(uploaded);
    throw error;
  }
  if (uploaded) await files.remove(old.profile.avatar);
  const artist = profileView(row, linked);
  await files.sign([artist]);
  return { artist };
}

async function saveWork(req: Request, actor: Account, id?: string) {
  const old: Work | null = id ? read(await db.from('studio_works').select('*').eq('id', id).maybeSingle()) : null;
  check(!id || old, 404, '未找到作品。');
  if (old) authorize(actor, old.artist_id);
  const input = await body(req);
  const patch = editWork(old, input, actor);
  await artistById(patch.artist_id);
  const uploaded = await files.prepareWork(input, old);
  check(old || uploaded, 400, '请选择作品图片或视频。');
  if (uploaded) Object.assign(patch.content, uploaded.patch);
  let row: Work | null;
  try {
    const query = old
      ? db.from('studio_works').update({ ...patch, version: old.version + 1 })
        .eq('id', old.id).eq('artist_id', old.artist_id).eq('version', old.version)
      : db.from('studio_works').insert({ ...patch, id: crypto.randomUUID(), sort_order: -Math.floor(Date.now() / 1000) });
    row = read(await query.select().maybeSingle());
    check(row, 409, '作品刚刚发生变化，请刷新后重试。');
  } catch (error) {
    await uploaded?.rollback();
    throw error;
  }
  await uploaded?.cleanup();
  const work = workView(row, true);
  await files.sign([work]);
  return { work };
}

async function route(req: Request, headers: Headers) {
  const requestUrl = new URL(req.url);
  const path = requestUrl.pathname.replace(/^\/(?:functions\/v1\/)?studio(?=\/|$)/, '');
  const action = req.method + ' ' + path;
  check(Number(req.headers.get('content-length') ?? 0) <= maxUpload, 413, '上传文件过大。');
  if (action === 'GET /public') return await catalog();
  if (action === 'GET /gallery') return await catalog(undefined, true);
  const picture = action.match(/^(?:GET|HEAD) \/gallery\/work\/([\w-]{1,64})\/(full|thumb)$/);
  if (picture) {
    const [row] = read(await publishedWorks().eq('id', picture[1]).returns<CoverRow[]>()) ?? [];
    return await files.streamWork(row, picture[2] === 'full' ? 'full' : 'thumb', requestUrl.searchParams.get('v'),
      headers, req.headers.get('range'), req.method === 'HEAD');
  }
  const portrait = action.match(/^GET \/gallery\/artist\/([\w-]{1,64})\/avatar$/);
  if (portrait) {
    const row = read(await db.from('studio_artists').select('active,profile')
      .eq('id', portrait[1]).eq('active', true).maybeSingle());
    return await files.streamAvatar(row, requestUrl.searchParams.get('v'), headers);
  }
  if (action === 'GET /covers') {
    return { photos: (await coverRows()).map(row => coverView(row, url)).filter(Boolean) };
  }
  const cover = action.match(/^GET \/covers\/([\w-]{1,64})\/(small|large)$/);
  if (cover) {
    const [row] = await coverRows(cover[1]);
    return await files.streamCover(row, cover[2] === 'small' ? 'small' : 'large', headers);
  }
  if (action === 'POST /login') return await login(await body(req));

  const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  check(token, 401, '请先登录工作室。');
  const { data, error } = await db.auth.getUser(token);
  check(data.user && !error, 401, '登录已失效，请重新登录。');
  if (action === 'POST /logout') {
    read(await db.auth.admin.signOut(token, 'local'));
    return { ok: true };
  }
  const { account, artist } = await identity(data.user.id);
  if (action === 'GET /studio') return await catalog(account);
  if (action === 'POST /password') return await changePassword(await body(req), data.user.id, account, artist);
  if (action === 'POST /artists') {
    check(admin(account), 403, '仅管理员可创建账号。');
    return await addArtist(await body(req));
  }
  const role = action.match(/^PATCH \/artists\/([\w-]+)\/role$/);
  if (role) return await setRole(req, role[1], account);
  const profile = action.match(/^PATCH \/artists\/([\w-]+)$/);
  if (profile) return await saveProfile(req, profile[1], account, false);
  const avatar = action.match(/^POST \/artists\/([\w-]+)\/avatar$/);
  if (avatar) return await saveProfile(req, avatar[1], account, true);
  const work = action.match(/^PATCH \/works\/([\w-]+)$/);
  if (work || action === 'POST /works') return await saveWork(req, account, work?.[1]);
  throw new InputError(404, '未找到接口。');
}

Deno.serve(async req => {
  const origin = req.headers.get('origin');
  const headers = new Headers({ 'cache-control': 'no-store', 'vary': 'Origin' });
  if (origin) {
    if (!/^(?:https:\/\/(?:www\.)?ma-tattoo\.com|https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)$/.test(origin)) {
      return Response.json({ error: '此来源不可访问。' }, { status: 403, headers });
    }
    headers.set('access-control-allow-origin', origin);
    headers.set('access-control-allow-methods', 'GET, HEAD, POST, PATCH, OPTIONS');
    headers.set('access-control-allow-headers', 'authorization, apikey, content-type, x-client-info, range');
    headers.set('access-control-expose-headers', 'content-range, accept-ranges, content-length');
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  try {
    const result = await route(req, headers);
    return result instanceof Response ? result : Response.json(result, { headers });
  } catch (e) {
    if (e instanceof InputError) return Response.json({ error: e.message }, { status: e.status, headers });
    // Do not log request payloads, user identifiers, passwords, JWTs, or signed object URLs.
    console.error('工作室请求失败', e instanceof Error ? e.name : 'DatabaseError');
    return Response.json({ error: '暂时无法完成请求，请稍后重试。' }, { status: 500, headers });
  }
});
