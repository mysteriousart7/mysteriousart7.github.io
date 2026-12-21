export type Fields = Record<string, unknown>;
export type Artist = { id: string; name: string; active: boolean; profile: Fields; version: number };
export type Work = {
  id: string; artist_id: string; kind: string; status: string; content: Fields; version: number;
};
export type Account = { artist_id: string; username: string; role: string };

export class InputError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function check(value: unknown, status: number, message: string): asserts value {
  if (!value) throw new InputError(status, message);
}

export function text(value: unknown, limit: number) {
  check(typeof value === 'string' && value.trim().length <= limit, 400, '字段格式有误或文字超出长度限制。');
  return value.trim();
}

export function usernameOf(value: unknown) {
  const name = text(value, 32).toLowerCase();
  check(/^[a-z0-9][a-z0-9._-]{1,31}$/.test(name) && !name.endsWith('.') && !name.includes('..'),
    400, '用户名需为 2 至 32 位，以英文字母或数字开头，可包含点、下划线和短横线。');
  return name;
}

export function passwordOf(input: Fields) {
  const password = input.password;
  check(typeof password === 'string' && password.length >= 8 && password.length <= 128 && password.trim(),
    400, '密码需要 8 至 128 个字符。');
  check(!('confirm' in input) || password === input.confirm, 400, '两次输入的密码不一致。');
  return password;
}

function flag(value: unknown) {
  check([true, false, 'true', 'false'].includes(value as boolean | string), 400, '选项格式错误。');
  return value === true || value === 'true';
}

export function isOwner(account: Account) {
  return account.role === 'admin' && account.artist_id === 'yuqi' && account.username === 'admin';
}

export function admin(account: Account) {
  return isOwner(account) || (account.role === 'admin' && account.artist_id !== 'yuqi' &&
    !!account.username && !['admin', 'yuqi'].includes(account.username));
}

export function validateRole(actor: Account, profile: Artist, input: Fields) {
  check(isOwner(actor), 403, '只有店主能设置管理员。');
  check(profile.id !== actor.artist_id, 403, '不能修改店主权限。');
  check(input.role === 'artist' || input.role === 'admin', 400, '请选择有效的账号权限。');
  check(profile.active || input.role === 'artist', 409, '请先启用这位纹身师的账号。');
  return input.role;
}

export function authorize(account: Account, artistId: string) {
  check(admin(account) || account.artist_id === artistId, 403, '无权管理其他纹身师的资料和作品。');
}

const profileLimits = { englishName: 100, bio: 3000, city: 100, specialty: 300, instagram: 200, xiaohongshu: 200 };
const workLimits = { title: 100, description: 500, placement: 80, style: 160, color: 80, size: 80, date: 10 };

function editFields(values: Fields, input: Fields, limits: Record<string, number>) {
  for (const [field, size] of Object.entries(limits)) {
    if (field in input) values[field] = text(input[field], size);
    else values[field] ??= '';
  }
}

// Explicit projections prevent account or internal metadata from leaking via JSON fields.
function pick(fields: Fields, keys: string[]): Fields {
  return Object.fromEntries(keys.map(key => [key, fields[key]]));
}

export function profileView(row: Artist, account?: Account | null): Fields {
  const profile = pick(row.profile, [...Object.keys(profileLimits), 'avatar', 'available']);
  const result = { ...profile, id: row.id, name: row.name };
  if (account === undefined) return result;
  return { ...result, active: row.active, username: account?.username ?? '', role: account && admin(account) ? 'admin' : 'artist' };
}

const itemKeys = ['image', 'thumb', 'srcset', 'width', 'height'];

// Old single-picture works need no database rewrite. Never copy full work
// metadata or client-provided URLs into a new media entry.
export function workItems(content: Fields, stored = false): Fields[] {
  const items = Array.isArray(content.media) ? content.media : [content];
  const keys = stored ? [...itemKeys, 'cover', 'coverSmall'] : itemKeys;
  return items.map(item => ({
    ...pick(item, keys), type: item.type === 'video' ? 'video' : 'image',
  }));
}

export function workView(row: Work, internal: boolean): Fields {
  const keys = Object.keys(workLimits);
  if (internal) keys.push('createdAt', 'updatedAt');
  const media = workItems(row.content);
  return {
    ...pick(row.content, keys), ...media[0], ...(Array.isArray(row.content.media) ? { media } : {}),
    ...(internal ? { mediaVersion: String(row.version) } : {}),
    id: row.id, artistId: row.artist_id, kind: row.kind, status: row.status,
  };
}

export function editProfile(row: Artist, input: Fields, actor: Account) {
  authorize(actor, row.id);
  for (const key of ['role', 'username', 'id', 'email', 'avatar', 'user_id']) {
    check(!(key in input), 403, '不可修改账号身份或直接指定头像地址。');
  }
  const name = 'name' in input ? text(input.name, 50) : row.name;
  check(name, 400, '请填写纹身师姓名。');
  const profile = { ...row.profile };
  editFields(profile, input, profileLimits);
  if ('available' in input) profile.available = flag(input.available);
  const active = 'active' in input ? flag(input.active) : row.active;
  check(active === row.active || (admin(actor) && actor.artist_id !== row.id && row.id !== 'yuqi'), 403, '无权变更此账号的启用状态。');
  return { name, active, profile };
}

export function editWork(old: Work | null, input: Fields, actor: Account) {
  const artist_id = old?.artist_id ?? text(input.artistId || actor.artist_id, 64);
  authorize(actor, artist_id);
  check(!input.artistId || input.artistId === artist_id, 403, '不能更改作品归属。');
  const kind = text(input.kind ?? old?.kind ?? 'photo', 20);
  const status = text(input.status ?? old?.status ?? 'draft', 20);
  check(['photo', 'design'].includes(kind), 400, '请选择纹身实拍或设计稿。');
  check(['draft', 'published', 'archived', 'trash'].includes(status), 400, '作品状态无效。');
  check(old?.status !== 'trash' || ['draft', 'trash'].includes(status), 400, '请先将作品恢复为草稿。');
  const now = new Date().toISOString();
  const content: Fields = old ? { ...old.content } : { createdAt: now, date: now.slice(0, 10) };
  editFields(content, input, workLimits);
  if (content.date) {
    const date = String(content.date);
    check(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date, 400, '完成日期无效。');
  }
  if (status === 'published') {
    check(content.title && content.description && content.placement, 400, '发布前请填写名称、简介和部位。');
  }
  content.updatedAt = now;
  return { artist_id, kind, status, content };
}
