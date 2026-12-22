// 가나안ERP v248 · 이름 + 숫자 4자리 로그인 서버 + 가나안요청 연동 (Cloudflare Worker)
// 웹 파일(public/)은 그대로 보여주고, /api/* 만 여기서 처리합니다.
//
// Cloudflare 대시보드 > canaan-erp > Settings > Variables and Secrets 에 넣을 Secret 3개:
//   SUPABASE_SERVICE_KEY : Supabase 새 DB의 secret 키 (sb_secret_...)  ※ 절대 저장소·채팅에 올리지 않기
//   PIN_SECRET           : 아무 긴 글자 (40자 이상 권장). 바꾸면 모든 PIN을 다시 정해야 함
//   SETUP_CODE           : 첫 관리자 만들 때 한 번 입력하는 암호 (아무 단어)
//   REQ_SUPABASE_KEY     : (v024) 가나안요청 Supabase의 secret 키. 가나안요청은 읽기만 합니다.
//   REQ_LINK_KEY         : (v248) 가나안요청 서버가 직원 본인 특근·연차를 물어볼 때 쓰는 열쇠 (영문·숫자 32자 이상). 가나안요청 쪽 ERP_LINK_KEY 와 같은 값
// SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY 는 wrangler.jsonc 의 vars 에 있습니다 (공개용).

const LOCK_TRIES = 5;          // 연속으로 틀리면 잠김
const LOCK_MINUTES = 10;       // 잠김 시간
const ROLES = ['관리자', '사용자'];
const SITES = ['세원', '대한전선', '삼우1공장', '삼우2공장', '충주', '석문'];
const enc = new TextEncoder();

class ApiError extends Error { constructor(message, status = 400, extra = {}) { super(message); this.status = status; this.extra = extra; } }
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');

export function cleanName(v) {
  if (typeof v !== 'string') return null;
  const n = v.normalize('NFC').trim().replace(/\s+/g, ' ');
  return !n || n.length > 30 || /[\u0000-\u001f\u007f@<>]/.test(n) ? null : n;
}
export const validPin = p => typeof p === 'string' && /^\d{4}$/.test(p);
export async function loginEmail(name) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode('canaan-erp-id-v1:' + name.toLowerCase()))).slice(0, 40) + '@login.canaan-erp.invalid';
}
export async function pinPassword(env, name, pin) {
  if (!env.PIN_SECRET || env.PIN_SECRET.length < 16) throw new ApiError('로그인 서버 설정(PIN_SECRET)을 확인해주세요.', 503);
  const key = await crypto.subtle.importKey('raw', enc.encode(env.PIN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  // Supabase 비밀번호 최대 72글자 → 'Ep!' + 64 = 67글자
  return 'Ep!' + hex(await crypto.subtle.sign('HMAC', key, enc.encode('canaan-erp-pin-v1:' + name.toLowerCase() + ':' + pin)));
}

function configured(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SERVICE_KEY) throw new ApiError('로그인 서버 설정(Supabase 키)을 확인해주세요.', 503);
}
async function sb(env, path, { method = 'GET', body, service = true, token, headers = {} } = {}) {
  const key = service ? env.SUPABASE_SERVICE_KEY : env.SUPABASE_PUBLISHABLE_KEY;
  const h = { apikey: key, 'content-type': 'application/json', ...headers };
  // supabase-js 와 같은 방식: 사용자 토큰이 없으면 Authorization 에도 apikey 와 똑같은 키를 넣음
  // (Auth 관리자 API는 Authorization 이 없으면 'requires a valid Bearer token' 으로 거절함)
  h.authorization = 'Bearer ' + (token || key);
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; const text = await r.text(); try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: r.ok, status: r.status, data };
}
// v209: 백업 함수 결과를 그대로 넘김 (큰 급여 자료도 서버에서 풀지 않음)
async function rpcRaw(env, fn, args) {
  const key = env.SUPABASE_SERVICE_KEY;
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify(args) });
  if (!r.ok) {
    const t = await r.text();
    const missing = r.status === 404 || /PGRST202|Could not find the function/i.test(t);
    throw new ApiError(missing ? '백업 SQL(v209)이 아직 설치되지 않았습니다.' : '백업 서버 오류 (' + r.status + ')', missing ? 503 : 502);
  }
  return new Response(r.body, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
async function storageFile(env, file) {
  const i = file.indexOf('/'), bucket = file.slice(0, i), name = file.slice(i + 1);
  if (i < 1 || !name || !/^[a-z0-9._-]+$/.test(bucket) || name.split('/').some(x => !x || x === '..' || x === '.')) throw new ApiError('파일 이름이 잘못되었습니다.', 400);
  const key = env.SUPABASE_SERVICE_KEY;
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/' + bucket + '/' + name.split('/').map(encodeURIComponent).join('/'), { headers: { apikey: key, authorization: 'Bearer ' + key } });
  if (!r.ok) throw new ApiError('파일을 못 받았습니다 (' + r.status + ')', r.status === 404 || r.status === 400 ? 404 : 502);
  return new Response(r.body, { status: 200, headers: { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'no-store' } });
}
async function backupToken(env) {
  if (!env.PIN_SECRET || env.PIN_SECRET.length < 16) throw new ApiError('서버 설정(PIN_SECRET)을 확인해주세요.', 503);
  const key = await crypto.subtle.importKey('raw', enc.encode(env.PIN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode('canaan-erp-backup-pc-v1'))).slice(0, 40);
}
async function sameText(a, b) {
  const [x, y] = await Promise.all([a, b].map(v => crypto.subtle.digest('SHA-256', enc.encode(String(v)))));
  const p = new Uint8Array(x), z = new Uint8Array(y); let d = 0; for (let i = 0; i < p.length; i++) d |= p[i] ^ z[i]; return d === 0;
}
const upMsg = d => d && typeof d === 'object' ? String(d.msg || d.message || d.error_description || d.error || '').slice(0, 120) : '';
async function must(p, msg) { const r = await p; if (!r.ok) throw new ApiError(msg + ' (' + r.status + ')', r.status >= 500 ? 502 : 500, { detail: r.data }); return r.data; }
async function readJson(req) {
  if ((req.headers.get('content-length') | 0) > 16384) throw new ApiError('요청이 너무 큽니다.', 413);
  try { const b = await req.json(); if (b && typeof b === 'object' && !Array.isArray(b)) return b; } catch {}
  throw new ApiError('요청 형식이 잘못되었습니다.');
}
const q = v => encodeURIComponent(v);
async function accountByName(env, name) {
  const rows = await must(sb(env, '/rest/v1/erp_accounts?select=*&name=eq.' + q(name)), '계정 조회 실패');
  return rows[0] || null;
}
async function countAccounts(env) {
  const r = await sb(env, '/rest/v1/erp_accounts?select=id', { headers: { prefer: 'count=exact', range: '0-0' } });
  if (!r.ok) throw new ApiError('계정 표(erp_accounts)가 없습니다. v007 SQL을 먼저 실행하세요.', 503);
  return r.data.length; // 0이면 비어 있음
}

// 로그인한 사람(요청의 토큰)이 관리자인지 확인
async function requireAdmin(req, env) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new ApiError('로그인이 필요합니다.', 401);
  const u = await sb(env, '/auth/v1/user', { service: false, token });
  if (!u.ok || !u.data?.id) throw new ApiError('로그인이 만료되었습니다. 다시 로그인해주세요.', 401);
  const rows = await must(sb(env, '/rest/v1/erp_accounts?select=*&id=eq.' + q(u.data.id)), '계정 조회 실패');
  const me = rows[0];
  if (!me || !me.active || me.role !== '관리자') throw new ApiError('admin만 할 수 있습니다.', 403);
  return me;
}

async function setSite(env, userId, site) {
  await must(sb(env, '/rest/v1/erp_user_access?user_id=eq.' + q(userId), { method: 'DELETE' }), '회사 설정 실패');
  if (site) await must(sb(env, '/rest/v1/erp_user_access', { method: 'POST', body: { user_id: userId, allowed_site: site } }), '회사 설정 실패');
}

async function createAccount(env, { name, pin, role, site, createdBy }) {
  name = cleanName(name);
  if (!name) throw new ApiError('이름을 확인해주세요. (30자 이내)');
  if (!validPin(pin)) throw new ApiError('비밀번호는 숫자 4자리입니다.');
  if (!ROLES.includes(role)) role = '사용자';
  if (site && !SITES.includes(site)) throw new ApiError('회사 값이 잘못되었습니다.');
  if (await accountByName(env, name)) throw new ApiError('같은 이름의 계정이 이미 있습니다. 이름 뒤에 숫자 등을 붙여주세요.', 409);
  const created = await sb(env, '/auth/v1/admin/users', { method: 'POST', body: { email: await loginEmail(name), password: await pinPassword(env, name, pin), email_confirm: true, user_metadata: { name } } });
  if (!created.ok || !created.data?.id) throw new ApiError('계정을 만들지 못했습니다. (' + created.status + (upMsg(created.data) ? ' · ' + upMsg(created.data) : '') + ')', 502);
  const id = created.data.id;
  const ins = await sb(env, '/rest/v1/erp_accounts', { method: 'POST', body: { id, name, role, created_by: createdBy || null } });
  if (!ins.ok) { await sb(env, '/auth/v1/admin/users/' + id, { method: 'DELETE' }); throw new ApiError('계정 저장 실패 (' + ins.status + ')', 502, { detail: ins.data }); }
  if (site) await setSite(env, id, site);
  return { id, name, role, site: site || null };
}

async function login(env, body) {
  const name = cleanName(body.name), pin = body.pin;
  if (!name || !validPin(pin)) throw new ApiError('이름과 숫자 4자리를 확인해주세요.');
  const acc = await accountByName(env, name);
  const fail = () => new ApiError('이름 또는 비밀번호가 맞지 않습니다.', 401);
  if (!acc) throw fail();
  if (!acc.active) throw new ApiError('사용 중지된 계정입니다. admin에게 문의하세요.', 403);
  const now = Date.now();
  if (acc.locked_until && Date.parse(acc.locked_until) > now) {
    const min = Math.ceil((Date.parse(acc.locked_until) - now) / 60000);
    throw new ApiError(`${LOCK_TRIES}번 틀려서 잠겼습니다. ${min}분 뒤에 다시 해주세요.`, 423);
  }
  const t = await sb(env, '/auth/v1/token?grant_type=password', { method: 'POST', service: false, body: { email: await loginEmail(name), password: await pinPassword(env, name, pin) } });
  if (!t.ok || !t.data?.access_token) {
    if (t.status === 429) throw new ApiError('요청이 많습니다. 잠시 후 다시 해주세요.', 429);
    if (t.status >= 500) throw new ApiError('로그인 서버 연결이 늦습니다. 잠시 후 다시 해주세요.', 502);
    const tries = (acc.fail_count || 0) + 1;
    const patch = tries >= LOCK_TRIES ? { fail_count: 0, locked_until: new Date(now + LOCK_MINUTES * 60000).toISOString() } : { fail_count: tries };
    await sb(env, '/rest/v1/erp_accounts?id=eq.' + q(acc.id), { method: 'PATCH', body: patch });
    if (tries >= LOCK_TRIES) throw new ApiError(`${LOCK_TRIES}번 틀려서 ${LOCK_MINUTES}분 동안 잠겼습니다.`, 423);
    throw new ApiError(`이름 또는 비밀번호가 맞지 않습니다. (${LOCK_TRIES - tries}번 남음)`, 401);
  }
  await sb(env, '/rest/v1/erp_accounts?id=eq.' + q(acc.id), { method: 'PATCH', body: { fail_count: 0, locked_until: null, last_login_at: new Date(now).toISOString() } });
  return { access_token: t.data.access_token, refresh_token: t.data.refresh_token, name: acc.name, role: acc.role };
}

// ----- v212: 공유달력 → 휴대폰 달력(위젯) 연결 링크 (.ics) -----
// 링크 = /cal/<비밀글자>.ics . 휴대폰 앱(ICSx⁵ 등)이 1시간마다 받아 가서 휴대폰 달력·위젯에 보여 줌. 보기만 됨.
// 표: erp_cal_feeds (v212 SQL). 화면에서는 못 읽고 이 서버만 secret 키로 읽음.
async function requireUser(req, env) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new ApiError('로그인이 필요합니다.', 401);
  const u = await sb(env, '/auth/v1/user', { service: false, token });
  if (!u.ok || !u.data?.id) throw new ApiError('로그인이 만료되었습니다. 다시 로그인해주세요.', 401);
  const rows = await must(sb(env, '/rest/v1/erp_accounts?select=*&id=eq.' + q(u.data.id)), '계정 조회 실패');
  const me = rows[0];
  if (!me || !me.active) throw new ApiError('사용할 수 없는 계정입니다.', 403);
  const acc = await must(sb(env, '/rest/v1/erp_user_access?select=allowed_site&user_id=eq.' + q(me.id)), '회사 설정 조회 실패');
  me.lockedSite = acc[0] && SITES.includes(acc[0].allowed_site) ? acc[0].allowed_site : null;
  return me;
}
const noFeedTable = r => !r.ok && (r.status === 404 || /erp_cal_feeds/.test(JSON.stringify(r.data || '')));
async function handleCalFeed(req, env, path) {
  const me = await requireUser(req, env), admin = me.role === '관리자';
  const b = await readJson(req);
  const mine = admin ? '' : '&account_id=eq.' + q(me.id);
  if (path === '/api/calfeed/list') {
    const r = await sb(env, '/rest/v1/erp_cal_feeds?select=*&revoked_at=is.null&order=created_at' + mine);
    if (noFeedTable(r)) throw new ApiError('휴대폰 달력 연결 표가 아직 없습니다. v212 SQL(1_설치)을 먼저 실행해주세요.', 503);
    if (!r.ok) throw new ApiError('연결 목록 조회 실패 (' + r.status + ')', 502);
    return json({ admin, boss: isBoss(me), lockedSite: me.lockedSite, feeds: r.data.map(f => ({ ...f, mine: f.account_id === me.id })) });
  }
  if (path === '/api/calfeed/create') {
    let site = b.site === '전체' ? '전체' : SITES.includes(b.site) ? b.site : null;
    if (!site) throw new ApiError('회사를 골라주세요.');
    if (me.lockedSite) site = me.lockedSite;
    const label = (typeof b.label === 'string' ? b.label.normalize('NFC').trim().replace(/\s+/g, ' ') : '').slice(0, 30) || me.name;
    const cnt = await must(sb(env, '/rest/v1/erp_cal_feeds?select=id&revoked_at=is.null&account_id=eq.' + q(me.id)), '조회 실패');
    if (cnt.length >= 30) throw new ApiError('연결 링크가 너무 많습니다. 안 쓰는 링크를 먼저 끊어주세요.');
    const raw = new Uint8Array(24); crypto.getRandomValues(raw);
    const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const row = { token, site, label, account_id: me.id, account_name: me.name };
    if (b.include_adv) row.include_adv = true; // v213: 그날 가불도 (v220: 사용자 12-17 누구나)
    const r = await sb(env, '/rest/v1/erp_cal_feeds?select=*', { method: 'POST', headers: { prefer: 'return=representation' }, body: row });
    if (row.include_adv && !r.ok && /include_adv/.test(JSON.stringify(r.data || ''))) throw new ApiError('가불 보이기는 v213 SQL(1_설치)을 먼저 실행해야 합니다.', 503);
    if (noFeedTable(r)) throw new ApiError('휴대폰 달력 연결 표가 아직 없습니다. v212 SQL(1_설치)을 먼저 실행해주세요.', 503);
    if (!r.ok) throw new ApiError('연결 링크 만들기 실패 (' + r.status + ')', 502);
    return json({ ...r.data[0], mine: true });
  }
  if (path === '/api/calfeed/revoke') {
    const id = String(b.id || '');
    if (!/^\d+$/.test(id)) throw new ApiError('링크 번호가 잘못되었습니다.');
    const r = await must(sb(env, '/rest/v1/erp_cal_feeds?id=eq.' + id + mine, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: { revoked_at: new Date().toISOString() } }), '끊기 실패');
    if (!r.length) throw new ApiError('끊을 수 있는 링크가 아닙니다.', 404);
    return json({ ok: true });
  }
  if (path === '/api/calfeed/adv') { // v220: 이미 휴대폰에 넣은 링크에 가불 보이기 켜기/끄기 (링크 그대로라 휴대폰에서 다시 할 것 없음)
    const id = String(b.id || '');
    if (!/^\d+$/.test(id)) throw new ApiError('링크 번호가 잘못되었습니다.');
    const r = await sb(env, '/rest/v1/erp_cal_feeds?id=eq.' + id + '&revoked_at=is.null' + mine, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: { include_adv: !!b.on } });
    if (!r.ok && /include_adv/.test(JSON.stringify(r.data || ''))) throw new ApiError('가불 보이기는 v213 SQL(1_설치)을 먼저 실행해야 합니다.', 503);
    if (!r.ok) throw new ApiError('바꾸기 실패 (' + r.status + ')', 502);
    if (!r.data?.length) throw new ApiError('바꿀 수 있는 링크가 아닙니다.', 404);
    return json({ ok: true, include_adv: !!r.data[0].include_adv });
  }
  throw new ApiError('없는 요청입니다.', 404);
}

// ICS 글자 처리
const icsText = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
export function icsFold(line) { // 한 줄 75바이트(UTF-8)씩 접기 (글자 중간에서 자르지 않음)
  const out = []; let cur = '', n = 0;
  for (const ch of line) { const len = enc.encode(ch).length; if (n + len > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; } cur += ch; n += len; }
  out.push(cur); return out.join('\r\n ');
}
const icsDay = s => String(s).slice(0, 10).replace(/-/g, '');
const addDay = (s, k) => { const d = new Date(String(s).slice(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const dayCount = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
const stamp = s => { const d = new Date(s || Date.now()); return (isNaN(d) ? new Date() : d).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''); };
export function buildIcs(events, site, nowIso, origin) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//canaan-erp//shared-calendar v212//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + icsText('가나안ERP 공유달력' + (site === '전체' ? '' : ' · ' + site)), 'X-WR-TIMEZONE:Asia/Seoul',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  const one = (e, uid, start, end, title) => {
    L.push('BEGIN:VEVENT', 'UID:' + uid + '@canaan-erp', 'DTSTAMP:' + stamp(e.updated_at || e.created_at || nowIso),
      'DTSTART;VALUE=DATE:' + icsDay(start), 'DTEND;VALUE=DATE:' + icsDay(addDay(end, 1)), 'SUMMARY:' + icsText(title),
      ...(e.event_type ? ['CATEGORIES:' + icsText(e.event_type)] : []), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  };
  for (const e of events) {
    if (!e.start_date || !e.title) continue;
    // v213: 가불은 하루 종일 일정이 아니라 밤 11:50~11:59 일정으로 → 위젯에서 공유달력 일정(하루 종일) 아래에 나옴
    if (e.event_type === '할일') { // v219: 체크리스트는 밤 11:40 (가불보다 위, 공유달력 아래)
      const d = icsDay(e.start_date);
      L.push('BEGIN:VEVENT', 'UID:' + e.id + '@canaan-erp', 'DTSTAMP:' + stamp(e.updated_at || nowIso), 'DTSTART:' + d + 'T144000Z', 'DTEND:' + d + 'T144900Z', 'SUMMARY:' + icsText(e.title), 'CATEGORIES:' + icsText('체크리스트'),
        ...(origin && e.todo_id ? ['URL:' + origin + '/?todo=' + e.todo_id, 'DESCRIPTION:' + icsText((e.checked ? '✓ 완료함. 다시 보기: ' : '체크하려면 누르세요 👉 ') + origin + '/?todo=' + e.todo_id)] : []), // v226
        'TRANSP:TRANSPARENT', 'END:VEVENT');
      continue;
    }
    if (e.event_type === '가불') {
      const d = icsDay(e.start_date);
      L.push('BEGIN:VEVENT', 'UID:' + e.id + '@canaan-erp', 'DTSTAMP:' + stamp(e.updated_at || nowIso), 'DTSTART:' + icsDay(addDay(e.start_date, 0)) + 'T145000Z', 'DTEND:' + d + 'T145900Z',
        'SUMMARY:' + icsText(e.title + (e.site ? ' · ' + e.site : '')), 'CATEGORIES:' + icsText('가불'),
        // v226: 달력에서 일정을 누르면 링크 → ERP가 열리고 바로 「확인 체크」 창 (사용자 12-17: 캘린더에서도 가불 체크)
        ...(origin && e.adv_id ? ['URL:' + origin + '/?adv=' + encodeURIComponent(e.adv_id), 'DESCRIPTION:' + icsText((e.checked ? '✓ 확인함. 다시 보기: ' : '체크하려면 누르세요 👉 ') + origin + '/?adv=' + encodeURIComponent(e.adv_id))] : []),
        'TRANSP:TRANSPARENT', 'END:VEVENT');
      continue;
    }
    const s = String(e.start_date).slice(0, 10), en = String(e.end_date || e.start_date).slice(0, 10) < s ? s : String(e.end_date || e.start_date).slice(0, 10);
    const title = (site === '전체' && e.site && e.site !== '전체' ? '[' + e.site + '] ' : '') + e.title;
    // ERP 달력과 같게: '기타'와 3일 이상 결근은 시작일·끝날만 표시 (v092, v148)
    if (en !== s && (e.event_type === '기타' || (e.event_type === '결근' && dayCount(s, en) >= 3))) {
      one(e, 'erp-' + e.id + '-s', s, s, title + ' (시작 ~' + Number(en.slice(5, 7)) + '/' + Number(en.slice(8, 10)) + ')');
      one(e, 'erp-' + e.id + '-e', en, en, title + ' (끝)');
    } else one(e, 'erp-' + e.id, s, en, title);
  }
  L.push('END:VCALENDAR');
  return L.map(icsFold).join('\r\n') + '\r\n';
}
// ----- v213: 대표님(총괄) 휴대폰 위젯에 그날 가불 + 확인 체크 -----
// 가불 = erp_pay_months site '공제·회사' data.adv[{id,d(지급일),nm,a,...}] (v182). 확인 기록 = erp_adv_checks (v213 SQL).
// 위젯에는 이름·금액·회사만 (계좌는 안 보냄). 지급일 지난 2주 ~ 앞으로 1달.
const isBoss = me => me && me.role === '관리자' && String(me.name || '').trim() === '가나안';
const won = n => Number(n || 0).toLocaleString('ko-KR') + '원';
async function advRows(env, fromDay, toDay, site) {
  const ym0 = fromDay.slice(0, 7);
  const r = await sb(env, '/rest/v1/erp_pay_months?select=site,ym,data&site=like.' + q('공제·*') + '&ym=gte.' + ym0);
  if (!r.ok) throw new Error('가불 조회 실패 ' + r.status);
  const out = [];
  for (const row of r.data || []) {
    const co = String(row.site || '').replace(/^공제·/, '');
    if (site && site !== '전체' && co !== site) continue;
    for (const x of (row.data?.adv || [])) {
      const d = String(x?.d || '').slice(0, 10);
      if (!x?.id || !x.nm || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d < fromDay || d > toDay) continue;
      out.push({ id: String(x.id), d, nm: String(x.nm), a: Number(x.a) || 0, co, ym: row.ym, bank: String(x.bank || ''), acct: String(x.acct || ''), acm: String(x.acm || '') }); // v231 계좌(위젯 복사용, 달력 링크엔 안 보냄)
    }
  }
  return out.sort((a, b) => a.d.localeCompare(b.d) || a.co.localeCompare(b.co) || a.nm.localeCompare(b.nm));
}
async function advChecks(env, ids) {
  if (!ids.length) return new Map();
  const r = await sb(env, '/rest/v1/erp_adv_checks?select=adv_id,checked_by,checked_at&adv_id=in.(' + ids.map(i => '"' + i.replace(/"/g, '') + '"').join(',') + ')');
  if (!r.ok) return new Map();
  return new Map(r.data.map(c => [c.adv_id, c]));
}
async function advEvents(env, kst, site) {
  const rows = await advRows(env, addDay(kst, -14), addDay(kst, 31), site);
  const ck = await advChecks(env, rows.map(r => r.id));
  return rows.map(r => ({ id: 'adv-' + r.id, adv_id: r.id, checked: ck.has(r.id), event_type: '가불', start_date: r.d, end_date: r.d, site: r.co,
    title: (ck.has(r.id) ? '✓ ' : '💰 ') + '가불 ' + r.nm + ' ' + won(r.a), updated_at: ck.get(r.id)?.checked_at || null }));
}
async function handleAdvCheck(req, env, path) {
  const me = await requireUser(req, env); // 사용자 12-17: 대표님 아니어도 체크 가능
  const b = await readJson(req);
  if (path === '/api/advcheck/list') {
    const kst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const rows = await advRows(env, addDay(kst, -31), kst, me.lockedSite || '전체');
    const t = await sb(env, '/rest/v1/erp_adv_checks?select=adv_id&limit=1');
    if (!t.ok) throw new ApiError('가불 확인 표가 아직 없습니다. v213 SQL(1_설치)을 먼저 실행해주세요.', 503);
    const ck = await advChecks(env, rows.map(r => r.id));
    return json({ today: kst, rows: rows.map(r => ({ ...r, checked_by: ck.get(r.id)?.checked_by || null, checked_at: ck.get(r.id)?.checked_at || null })) });
  }
  if (path === '/api/advcheck/setmany') return json({ ok: true, n: await advSetMany(env, me, b.ids, !!b.on) }); // v228
  if (path === '/api/advcheck/set') {
    const id = String(b.id || '');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw new ApiError('가불 번호가 잘못되었습니다.');
    if (b.on) await must(sb(env, '/rest/v1/erp_adv_checks', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: { adv_id: id, checked_by: me.name, checked_at: new Date().toISOString() } }), '확인 저장 실패');
    else await must(sb(env, '/rest/v1/erp_adv_checks?adv_id=eq.' + q(id), { method: 'DELETE' }), '확인 취소 실패');
    return json({ ok: true });
  }
  throw new ApiError('없는 요청입니다.', 404);
}
// v228: 위젯 앱 공유달력 (월간·주간). 하루마다 한 줄씩 풀어서 보냄. ERP 달력처럼 '기타'·3일 이상 결근은 시작·끝날만
async function widgetCal(req, env) {
  const me = await requireUser(req, env);
  const b = await readJson(req);
  const okDay = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
  if (!okDay(b.from) || !okDay(b.to) || b.to < b.from || dayCount(b.from, b.to) > 62) throw new ApiError('기간이 잘못되었습니다.');
  let site = b.site === '전체' || !b.site ? '전체' : SITES.includes(b.site) ? b.site : '전체';
  if (me.lockedSite) site = me.lockedSite;
  const { from, to } = b;
  const ev = await must(sb(env, '/rest/v1/sewon_calendar_events?select=id,site,event_type,title,start_date,end_date&start_date=lte.' + to + '&or=(end_date.gte.' + from + ',and(end_date.is.null,start_date.gte.' + from + '))&order=start_date&limit=3000'), '일정 조회 실패');
  const list = ev.filter(e => site === '전체' || !e.site || e.site === '전체' || e.site === site);
  list.push(...await hireExitEvents(env, from, to, site).catch(() => []));
  const out = [];
  for (const e of list) {
    if (!e.start_date || !e.title) continue;
    const s0 = String(e.start_date).slice(0, 10), en0 = String(e.end_date || e.start_date).slice(0, 10), en = en0 < s0 ? s0 : en0;
    const row = d => ({ d, t: e.title, k: e.event_type || '', s: e.site || '' });
    if (en !== s0 && (e.event_type === '기타' || (e.event_type === '결근' && dayCount(s0, en) >= 3))) {
      if (s0 >= from && s0 <= to) out.push({ ...row(s0), t: e.title + ' (시작)' });
      if (en >= from && en <= to) out.push({ ...row(en), t: e.title + ' (끝)' });
      continue;
    }
    for (let d = s0 < from ? from : s0; d <= en && d <= to; d = addDay(d, 1)) out.push(row(d));
  }
  out.sort((a, b2) => a.d.localeCompare(b2.d) || a.s.localeCompare(b2.s) || a.t.localeCompare(b2.t));
  return json({ site, locked: !!me.lockedSite, sites: SITES, ev: out.slice(0, 2500) });
}
// v228: 가불 전체 완료 (위젯 「전체 완료」)
async function advSetMany(env, me, ids, on) {
  const ok = (Array.isArray(ids) ? ids : []).map(String).filter(i => /^[A-Za-z0-9_-]{1,40}$/.test(i)).slice(0, 200);
  if (!ok.length) throw new ApiError('체크할 가불이 없습니다.');
  if (on) await must(sb(env, '/rest/v1/erp_adv_checks', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: ok.map(id => ({ adv_id: id, checked_by: me.name, checked_at: new Date().toISOString() })) }), '확인 저장 실패');
  else await must(sb(env, '/rest/v1/erp_adv_checks?adv_id=in.(' + ok.map(i => '"' + i + '"').join(',') + ')', { method: 'DELETE' }), '확인 취소 실패');
  return ok.length;
}
// v227: 전용 위젯 앱(안드로이드) — 오늘 가불 + 지난날 확인 안 한 가불 + 체크리스트를 한 번에
async function widgetToday(req, env) {
  const me = await requireUser(req, env);
  const kst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const rows = await advRows(env, addDay(kst, -31), kst, me.lockedSite || '전체');
  const ck = await advChecks(env, rows.map(r => r.id));
  const adv = rows.map(r => ({ id: r.id, d: r.d, nm: r.nm, a: r.a, co: r.co, ym: r.ym, bank: r.bank, acct: r.acct, acm: r.acm, by: ck.get(r.id)?.checked_by || null, at: ck.get(r.id)?.checked_at || null }))
    .filter(r => r.d === kst || !r.at); // 오늘 것은 다, 지난날 것은 확인 안 한 것만
  let todo = [], todoErr = null;
  try {
    const t = await todoRows(env, new Date(Date.parse(kst + 'T00:00:00+09:00')).toISOString());
    todo = t.map(x => ({ id: x.id, text: x.text, by: x.done_by || null, at: x.done_at || null, made: x.created_by || null }));
  } catch (e) { todoErr = e.message || '체크리스트를 못 불러옴'; }
  return json({ today: kst, me: me.name, adv, todo, todoErr });
}
// v218: ERP 달력처럼 직원 정보의 입사일·퇴사일도 위젯에 (이름·입사/퇴사만. 생일은 주민번호라 안 보냄)
async function hireExitEvents(env, from, to, site) {
  const r = await sb(env, '/rest/v1/sewon_employees?select=id,name,site,hire_date,termination_date&or=(and(hire_date.gte.' + from + ',hire_date.lte.' + to + '),and(termination_date.gte.' + from + ',termination_date.lte.' + to + '))&limit=2000');
  if (!r.ok) throw new Error('직원 조회 실패 ' + r.status);
  const out = [];
  for (const e of r.data || []) {
    const co = e.site || '세원';
    if (site && site !== '전체' && co !== site) continue;
    const h = String(e.hire_date || '').slice(0, 10), t = String(e.termination_date || '').slice(0, 10);
    if (h >= from && h <= to) out.push({ id: 'hire-' + e.id, site: co, event_type: '입사', title: e.name + ' 입사', start_date: h, end_date: h });
    if (t >= from && t <= to) out.push({ id: 'exit-' + e.id, site: co, event_type: '퇴사', title: e.name + ' 퇴사', start_date: t, end_date: t });
  }
  return out;
}
// ----- v219: 가불 장부 아래 「대표님 확인 체크리스트」 (직접 적기 → 대표님 체크). 표 erp_todo (v219 SQL) -----
async function todoRows(env, sinceIso) {
  const r = await sb(env, '/rest/v1/erp_todo?select=id,text,created_by,created_at,done_by,done_at&deleted_at=is.null&or=(done_at.is.null,done_at.gte.' + q(sinceIso) + ')&order=created_at&limit=300');
  if (!r.ok) throw new ApiError('체크리스트 표가 아직 없습니다. v219 SQL(1_설치)을 먼저 실행해주세요.', 503);
  return r.data || [];
}
async function todoEvents(env, kst) {
  const rows = await todoRows(env, new Date(Date.parse(addDay(kst, -7) + 'T00:00:00+09:00')).toISOString());
  return rows.map(t => {
    const day = t.done_at ? new Date(Date.parse(t.done_at) + 9 * 3600e3).toISOString().slice(0, 10) : kst; // 안 한 건 오늘에 계속
    return { id: 'todo-' + t.id, todo_id: t.id, checked: !!t.done_at, event_type: '할일', start_date: day, end_date: day, title: t.done_at ? '✓ ' + t.text + ' (' + (t.done_by || '') + ' ' + new Date(Date.parse(t.done_at) + 9 * 3600e3).toISOString().slice(11, 16) + ')' : '☐ ' + t.text, updated_at: t.done_at || t.created_at };
  });
}
async function handleTodo(req, env, path) {
  const me = await requireUser(req, env), boss = isBoss(me);
  const b = await readJson(req);
  if (path === '/api/todo/list') {
    const rows = await todoRows(env, new Date(Date.now() - 30 * 864e5).toISOString());
    return json({ boss, me: me.name, admin: me.role === '관리자', rows });
  }
  if (path === '/api/todo/add') {
    const text = (typeof b.text === 'string' ? b.text.normalize('NFC').replace(/\s+/g, ' ').trim() : '').slice(0, 200);
    if (!text) throw new ApiError('내용을 적어주세요.');
    const r = await sb(env, '/rest/v1/erp_todo?select=id,text,created_by,created_at,done_by,done_at', { method: 'POST', headers: { prefer: 'return=representation' }, body: { text, created_by: me.name } });
    if (!r.ok) throw new ApiError('체크리스트 표가 아직 없습니다. v219 SQL(1_설치)을 먼저 실행해주세요.', 503);
    return json(r.data[0]);
  }
  const id = String(b.id || '');
  if (!/^\d+$/.test(id)) throw new ApiError('번호가 잘못되었습니다.');
  if (path === '/api/todo/check') {
    // 사용자 12-17: 대표님 아니어도 체크 가능 (누가 체크했는지 이름이 남음)
    const body = b.on ? { done_by: me.name, done_at: new Date().toISOString() } : { done_by: null, done_at: null };
    const r = await must(sb(env, '/rest/v1/erp_todo?id=eq.' + id + '&select=id,text,created_by,created_at,done_by,done_at', { method: 'PATCH', headers: { prefer: 'return=representation' }, body }), '체크 저장 실패');
    return json(r[0] || {});
  }
  if (path === '/api/todo/del') {
    const rows = await must(sb(env, '/rest/v1/erp_todo?select=id,created_by,done_at&id=eq.' + id), '조회 실패');
    const t = rows[0]; if (!t) throw new ApiError('없는 항목입니다.', 404);
    if (!(boss || me.role === '관리자' || t.created_by === me.name)) throw new ApiError('지울 수 없습니다.', 403);
    await must(sb(env, '/rest/v1/erp_todo?id=eq.' + id, { method: 'PATCH', body: { deleted_at: new Date().toISOString() } }), '지우기 실패');
    return json({ ok: true });
  }
  throw new ApiError('없는 요청입니다.', 404);
}
async function serveCalFeed(env, ctx, token, origin) {
  const notFound = () => new Response('없는 링크이거나 끊긴 링크입니다.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return notFound();
  configured(env);
  let f = await sb(env, '/rest/v1/erp_cal_feeds?select=id,site,include_adv&revoked_at=is.null&token=eq.' + q(token));
  if (!f.ok) f = await sb(env, '/rest/v1/erp_cal_feeds?select=id,site&revoked_at=is.null&token=eq.' + q(token)); // v213 SQL 전
  if (!f.ok || !f.data?.[0]) return notFound();
  const feed = f.data[0];
  const kst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const from = addDay(kst, -31), to = addDay(kst, 92); // 지난 1달 ~ 앞으로 3달
  const ev = await sb(env, '/rest/v1/sewon_calendar_events?select=id,site,event_type,title,start_date,end_date,created_at,updated_at&start_date=lte.' + to + '&or=(end_date.gte.' + from + ',and(end_date.is.null,start_date.gte.' + from + '))&order=start_date&limit=3000');
  if (!ev.ok) return new Response('일정을 불러오지 못했습니다.', { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  const list = ev.data.filter(e => feed.site === '전체' || !e.site || e.site === '전체' || e.site === feed.site);
  list.push(...await hireExitEvents(env, from, to, feed.site).catch(e => { console.error('입퇴사 일정 실패', e); return []; }));
  if (feed.include_adv) list.push(...await advEvents(env, kst, feed.site).catch(e => { console.error('가불 일정 실패', e); return []; }));
  if (feed.include_adv) list.push(...await todoEvents(env, kst).catch(e => { console.error('체크리스트 일정 실패', e); return []; }));
  const p = sb(env, '/rest/v1/erp_cal_feeds?id=eq.' + feed.id, { method: 'PATCH', body: { last_used_at: new Date().toISOString() } }).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(p); else await p;
  return new Response(buildIcs(list, feed.site, new Date().toISOString(), origin), { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'content-disposition': 'inline; filename="canaan-erp.ics"' } });
}

export async function handleApi(req, env, path) {
  configured(env);
  // v209: PC 자동 백업(윈도우 예약 작업)이 백업본을 받아 가는 길. 로그인 대신 백업 열쇠(token)로 확인, 읽기만 함
  if (path === '/api/backup/pc' && req.method === 'GET') {
    const u = new URL(req.url), tok = u.searchParams.get('token') || '';
    if (!(await sameText(tok, await backupToken(env)))) throw new ApiError('백업 열쇠가 맞지 않습니다.', 403);
    // v242: 사진·서류 파일 자체 받기 (보관함/파일경로). 읽기만
    const file = u.searchParams.get('file');
    if (file) return storageFile(env, file);
    const tbl = u.searchParams.get('tbl');
    return tbl ? rpcRaw(env, 'erp_backup_rows', { p_tbl: tbl }) : rpcRaw(env, 'erp_backup_status', {});
  }
  if (path === '/api/status' && req.method === 'GET') return json({ needs_setup: (await countAccounts(env)) === 0, setup_ready: !!env.SETUP_CODE });
  if (req.method !== 'POST' && !(path === '/api/accounts' && req.method === 'GET')) throw new ApiError('지원하지 않는 요청입니다.', 405);

  if (path === '/api/req/my') return json(await reqMy(req, env)); // v248: 가나안요청 서버 → 직원 본인 특근·연차 (읽기만)
  if (path === '/api/login') return json(await login(env, await readJson(req)));
  if (path === '/api/refresh') { // v227: 위젯 앱 로그인 유지 (refresh_token → 새 access_token)
    const b = await readJson(req);
    if (typeof b.refresh_token !== 'string' || !b.refresh_token) throw new ApiError('다시 로그인해주세요.', 401);
    const t = await sb(env, '/auth/v1/token?grant_type=refresh_token', { method: 'POST', service: false, body: { refresh_token: b.refresh_token } });
    if (!t.ok || !t.data?.access_token) throw new ApiError('로그인이 만료되었습니다. 다시 로그인해주세요.', 401);
    return json({ access_token: t.data.access_token, refresh_token: t.data.refresh_token });
  }

  if (path === '/api/setup') {
    const b = await readJson(req);
    if (!env.SETUP_CODE) throw new ApiError('Cloudflare에 SETUP_CODE가 없습니다.', 503);
    if (typeof b.setup_code !== 'string' || b.setup_code !== env.SETUP_CODE) throw new ApiError('설치 암호가 맞지 않습니다.', 403);
    if ((await countAccounts(env)) !== 0) throw new ApiError('이미 admin 계정이 있습니다.', 409);
    return json(await createAccount(env, { name: b.name, pin: b.pin, role: '관리자', site: null }));
  }

  if (path.startsWith('/api/calfeed/')) return await handleCalFeed(req, env, path); // v212
  if (path.startsWith('/api/advcheck/')) return await handleAdvCheck(req, env, path); // v213
  if (path.startsWith('/api/todo/')) return await handleTodo(req, env, path); // v219
  if (path === '/api/widget/today') return await widgetToday(req, env); // v227 전용 위젯 앱
  if (path === '/api/widget/cal') return await widgetCal(req, env); // v228 공유달력 위젯
  const me = await requireAdmin(req, env);
  if (path === '/api/accounts' && req.method === 'GET') {
    const accs = await must(sb(env, '/rest/v1/erp_accounts?select=id,name,role,active,locked_until,last_login_at,created_at&order=created_at'), '계정 목록 실패');
    const sites = await must(sb(env, '/rest/v1/erp_user_access?select=user_id,allowed_site'), '회사 설정 조회 실패');
    const m = new Map(sites.map(s => [s.user_id, s.allowed_site]));
    return json(accs.map(a => ({ ...a, site: m.get(a.id) || null, me: a.id === me.id })));
  }
  const b = await readJson(req);
  if (path.startsWith('/api/link/')) return json(await handleLink(env, path, b));
  // v209: 매일 10시 30분 백업 (DB가 pg_cron 으로 스스로 함). 관리자 화면에서 상태 보기·지금 백업·엑셀 받기·PC 설치 파일
  if (path === '/api/backup/status') return rpcRaw(env, 'erp_backup_status', {});
  if (path === '/api/backup/rows') return rpcRaw(env, 'erp_backup_rows', { p_tbl: String(b.tbl || '') });
  if (path === '/api/backup/run') return rpcRaw(env, 'erp_backup_run_now', { p_by: me.name || '관리자' });
  if (path === '/api/backup/file') return storageFile(env, String(b.file || '')); // v244: ERP 화면에서 백업 폴더로 저장할 때
  if (path === '/api/backup/pc-token') return json({ token: await backupToken(env) });
  if (path === '/api/accounts') return json(await createAccount(env, { name: b.name, pin: b.pin, role: b.role, site: b.site || null, createdBy: me.id }));

  const rows = await must(sb(env, '/rest/v1/erp_accounts?select=*&id=eq.' + q(String(b.id || ''))), '계정 조회 실패');
  const acc = rows[0]; if (!acc) throw new ApiError('계정을 찾을 수 없습니다.', 404);
  const otherAdmins = async () => (await must(sb(env, '/rest/v1/erp_accounts?select=id&role=eq.' + q('관리자') + '&active=eq.true&id=neq.' + q(acc.id)), '조회 실패')).length;

  if (path === '/api/accounts/pin') {
    if (!validPin(b.pin)) throw new ApiError('비밀번호는 숫자 4자리입니다.');
    await must(sb(env, '/auth/v1/admin/users/' + acc.id, { method: 'PUT', body: { password: await pinPassword(env, acc.name, b.pin) } }), 'PIN 변경 실패');
    await sb(env, '/rest/v1/erp_accounts?id=eq.' + q(acc.id), { method: 'PATCH', body: { fail_count: 0, locked_until: null } });
    return json({ ok: true });
  }
  if (path === '/api/accounts/active') {
    const active = !!b.active;
    if (!active && acc.role === '관리자' && (await otherAdmins()) === 0) throw new ApiError('마지막 admin은 사용 중지할 수 없습니다.');
    await must(sb(env, '/auth/v1/admin/users/' + acc.id, { method: 'PUT', body: { ban_duration: active ? 'none' : '876000h' } }), '상태 변경 실패');
    await must(sb(env, '/rest/v1/erp_accounts?id=eq.' + q(acc.id), { method: 'PATCH', body: { active, fail_count: 0, locked_until: null } }), '상태 변경 실패');
    return json({ ok: true });
  }
  if (path === '/api/accounts/role') {
    if (!ROLES.includes(b.role)) throw new ApiError('권한 값이 잘못되었습니다.');
    if (b.role !== '관리자' && acc.role === '관리자' && (await otherAdmins()) === 0) throw new ApiError('마지막 admin의 권한은 바꿀 수 없습니다.');
    await must(sb(env, '/rest/v1/erp_accounts?id=eq.' + q(acc.id), { method: 'PATCH', body: { role: b.role } }), '권한 변경 실패');
    return json({ ok: true });
  }
  if (path === '/api/accounts/site') {
    if (b.site && !SITES.includes(b.site)) throw new ApiError('회사 값이 잘못되었습니다.');
    await setSite(env, acc.id, b.site || null);
    return json({ ok: true });
  }
  throw new ApiError('없는 요청입니다.', 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // v212: 휴대폰 달력 연결 링크 (로그인 없이, 비밀 링크로만)
    { const m = url.pathname.match(/^\/cal\/([^/]+)\.ics$/); if (m && (req.method === 'GET' || req.method === 'HEAD')) { try { return await serveCalFeed(env, ctx, m[1], url.origin); } catch (e) { console.error(e); return new Response('잠시 후 다시 해주세요.', { status: 500 }); } } }
    if (url.pathname.startsWith('/api/')) {
      try {
        const origin = req.headers.get('origin');
        if (req.method !== 'GET' && origin && origin !== url.origin) throw new ApiError('허용되지 않은 요청 출처입니다.', 403);
        return await handleApi(req, env, url.pathname);
      } catch (e) {
        if (e instanceof ApiError) return json({ message: e.message }, e.status);
        console.error(e);
        return json({ message: '서버 오류가 났습니다. 잠시 후 다시 해주세요.' }, 500);
      }
    }
    return env.ASSETS.fetch(req);
  },
  // v024: 10분마다 가나안요청 기록 가져오기 (wrangler.jsonc triggers.crons)
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => { try { configured(env); if (env.REQ_SUPABASE_KEY) await runLink(env, '자동'); } catch (e) { console.error('가나안요청 연동 실패', e && e.message); } })());
  }
};

// ───────────────────────── v024 · 가나안요청 연동 ─────────────────────────
// 가나안요청(별도 Supabase)의 물품 지급·연차 승인을 읽어서 ERP 피복 현황·달력(연차)에 넣습니다.
// 가나안요청 DB는 읽기(GET)만 합니다. 아무것도 바꾸지 않습니다.
// Cloudflare 에 넣을 것: vars REQ_SUPABASE_URL (wrangler.jsonc), Secret REQ_SUPABASE_KEY (가나안요청 sb_secret 키)
const LINK_SOURCE = '가나안요청';
// 가나안요청 품목 묶음(item_group) → ERP 피복 14품목. 띄어쓰기는 무시하고 비교합니다.
export const LINK_ITEM_MAP = {
  '상의(여름반팔)': '여름상의', '하의(여름바지)': '여름하의', '하의(춘추복)': '춘추하의', '하의(겨울바지)': '겨울하의',
  '상의(조끼)': '조끼', '상의(바람막이)': '바람막이', '겨울후리스': '후리스', '후리스': '후리스', '상의(패딩)': '패딩',
  '안전화': '안전화', '안전장화': '안전장화', '장화': '장화', '안전방화': '안전방화', '안전모': '안전모', '우비': '우비'
};
const LEAVE_TYPES = ['연차', '오전 반차', '오후 반차'];
const WORK_TYPES = ['특근', '조출', '잔업']; // v076: 달력에 그대로 이 종류로 표시
export const nameKey = v => String(v || '').normalize('NFC').replace(/\s+/g, '');
export const linkItem = g => LINK_ITEM_MAP[nameKey(g)] || null;
const ymd = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜
const mmdd = s => s ? s.slice(5) : '';
export function leaveDays(a) {
  if (a.application_type !== '연차') return 0.5;
  const n = Number(a.leave_days);
  if (n > 0) return Math.min(n, 31);
  const s = Date.parse(a.start_date), e = Date.parse(a.end_date || a.start_date);
  return Math.min(31, Math.max(1, Math.round((e - s) / 864e5) + 1));
}

async function req(env, path) {
  if (!env.REQ_SUPABASE_URL || !env.REQ_SUPABASE_KEY) throw new ApiError('가나안요청 연결 설정(REQ_SUPABASE_KEY)이 아직 없습니다. 넣는 순서 3번을 해주세요.', 503);
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(env.REQ_SUPABASE_URL.replace(/\/$/, '') + path, { headers: { apikey: env.REQ_SUPABASE_KEY, authorization: 'Bearer ' + env.REQ_SUPABASE_KEY, range: `${from}-${from + 999}` } });
    if (!r.ok) throw new ApiError('가나안요청 읽기 실패 (' + r.status + ')', 502);
    const rows = await r.json(); out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// 이름 → ERP 직원 짝짓기. 관리자가 고른 짝이 먼저, 그다음 재직 중 같은 이름이 한 명일 때만.
export function matchPerson(name, emps, nameMap, onDate) {
  const k = nameKey(name);
  if (!k) return { reason: '이름 없음' };
  if (nameMap.has(k)) return { emp: emps.find(e => e.id === nameMap.get(k)) || null, reason: nameMap.get(k) && !emps.find(e => e.id === nameMap.get(k)) ? '고른 직원이 없어짐' : '' };
  const same = emps.filter(e => nameKey(e.name) === k);
  const day = onDate || ymd(new Date());
  const working = same.filter(e => e.employment_status !== '퇴사' && (!e.termination_date || e.termination_date >= day));
  const pick = working.length ? working : same;
  if (pick.length === 1) return { emp: pick[0], reason: '' };
  if (!pick.length) return { reason: 'ERP에 없음' };
  return { reason: `같은 이름 ${pick.length}명` };
}

// Cloudflare 무료 요금제는 한 번에 외부 호출 50번까지라서, 미리 한 번에 읽고 → 메모리에서 정하고 → 한 번에 씁니다.
const REC_KEYS = ['kind', 'source_id', 'source_date', 'person', 'content', 'item', 'size', 'leave_type', 'start_date', 'end_date', 'start_time', 'end_time', 'leave_days', 'employee_id', 'result', 'reason', 'erp_event_id'];
const uKeyOf = (e, i) => e + '|' + i;
const cKeyOf = (e, d, t = '연차') => e + '|' + t + '|' + d;
const hhmm = t => t ? String(t).slice(0, 5) : '';

// 작업 묶음: 피복 칸 저장, 달력 새로 만들기, 연동 기록 저장
function newPlan(uni, cal) { return { uni, cal, uniPut: new Map(), calAdd: [], recs: [] }; }

// 피복: 더 최근 지급 기록이 이미 있으면 그대로 둠
function decideUniform(plan, rec, emp) {
  const k = uKeyOf(emp.id, rec.item), cur = plan.uni.get(k);
  if (cur && cur.status === '지급' && cur.issued_on && cur.issued_on > rec.source_date) return { result: '이미있음', reason: `ERP에 더 최근 지급(${cur.issued_on})이 있음` };
  if (cur && cur.status === '지급' && cur.issued_on === rec.source_date && (!rec.size || cur.size === rec.size)) return { result: '이미있음', reason: 'ERP에 같은 날 지급이 이미 있음' };
  const row = { employee_id: emp.id, item: rec.item, status: '지급', issued_on: rec.source_date, size: rec.size || cur?.size || null, source: LINK_SOURCE, note: `${LINK_SOURCE} ${mmdd(rec.source_date)} 지급` };
  const reason = cur && cur.status !== '지급' ? `${cur.status}→지급` : '';
  plan.uni.set(k, row); plan.uniPut.set(k, row);
  return { result: '반영', reason };
}
// 연차: 같은 사람·같은 시작일 연차가 이미 있으면 새로 안 만들고 짝만 지음
function decideLeave(plan, rec, emp) {
  const k = cKeyOf(emp.id, rec.start_date), ex = plan.cal.get(k);
  if (ex) return { result: '이미있음', reason: ex.id ? 'ERP 달력에 같은 날 연차가 이미 있음' : '같은 날 다른 가나안요청 연차와 겹침', erp_event_id: ex.id || null };
  const row = { site: emp.site || '세원', event_type: '연차', title: `${emp.name} ${rec.leave_type}`, start_date: rec.start_date, end_date: rec.end_date && rec.end_date !== rec.start_date ? rec.end_date : null, employee_id: emp.id, leave_days: rec.leave_days, memo: `${LINK_SOURCE} 승인 #${rec.source_id}` };
  plan.cal.set(k, { id: null }); plan.calAdd.push({ row, rec });
  return { result: '반영', reason: '', erp_event_id: null };
}
// 특근·조출·잔업: 같은 사람·같은 날·같은 종류가 이미 있으면 새로 안 만듦
function decideWork(plan, rec, emp) {
  const t = rec.leave_type, k = cKeyOf(emp.id, rec.start_date, t), ex = plan.cal.get(k);
  if (ex) return { result: '이미있음', reason: ex.id ? `ERP 달력에 같은 날 ${t}이 이미 있음` : `같은 날 다른 가나안요청 ${t}과 겹침`, erp_event_id: ex.id || null };
  const time = rec.start_time || rec.end_time ? ` ${hhmm(rec.start_time)}~${hhmm(rec.end_time)}` : '';
  const row = { site: emp.site || '세원', event_type: t, title: `${emp.name} ${t}${time}`, start_date: rec.start_date, end_date: rec.end_date && rec.end_date !== rec.start_date ? rec.end_date : null, employee_id: emp.id, leave_days: null, memo: `${LINK_SOURCE} 승인 #${rec.source_id}` };
  plan.cal.set(k, { id: null }); plan.calAdd.push({ row, rec });
  return { result: '반영', reason: '', erp_event_id: null };
}
const decide = (plan, rec, emp) => rec.kind === '피복' ? decideUniform(plan, rec, emp) : rec.kind === '근무' ? decideWork(plan, rec, emp) : decideLeave(plan, rec, emp);

async function loadPlan(env, empId) {
  const f = empId ? '&employee_id=eq.' + q(empId) : '';
  const [u, c] = await Promise.all([
    must(sb(env, '/rest/v1/erp_uniform_items?select=employee_id,item,status,size,issued_on' + f), '피복 조회 실패'),
    must(sb(env, '/rest/v1/sewon_calendar_events?select=id,employee_id,start_date,event_type&event_type=in.(' + ['연차', ...WORK_TYPES].map(t => '"' + t + '"').join(',') + ')&employee_id=not.is.null' + f), '달력 조회 실패')
  ]);
  return newPlan(new Map(u.map(r => [uKeyOf(r.employee_id, r.item), r])), new Map(c.map(r => [cKeyOf(r.employee_id, r.start_date, r.event_type), r])));
}
async function commitPlan(env, plan) {
  if (plan.uniPut.size) await must(sb(env, '/rest/v1/erp_uniform_items?on_conflict=employee_id,item', { method: 'POST', body: [...plan.uniPut.values()], headers: { prefer: 'resolution=merge-duplicates,return=minimal' } }), '피복 저장 실패');
  if (plan.calAdd.length) {
    const made = await must(sb(env, '/rest/v1/sewon_calendar_events', { method: 'POST', body: plan.calAdd.map(x => x.row), headers: { prefer: 'return=representation' } }), '달력 저장 실패');
    plan.calAdd.forEach((x, i) => { x.rec.erp_event_id = made[i]?.id || null; });
  }
  if (plan.recs.length) {
    const now = new Date().toISOString();
    const body = plan.recs.map(r => { const o = { source: LINK_SOURCE, updated_at: now }; REC_KEYS.forEach(k => { o[k] = r[k] ?? null; }); return o; });
    await must(sb(env, '/rest/v1/erp_link_records?on_conflict=source,kind,source_id', { method: 'POST', body, headers: { prefer: 'resolution=merge-duplicates,return=minimal' } }), '연동 기록 저장 실패');
  }
}

export async function runLink(env, who = '자동') {
  const st = (await must(sb(env, '/rest/v1/erp_link_state?select=*&id=eq.1'), '연동 표가 없습니다. v024 SQL을 먼저 실행하세요.'))[0];
  if (!st) throw new ApiError('연동 표가 없습니다. v024 SQL을 먼저 실행하세요.', 503);
  if (st.running_until && Date.parse(st.running_until) > Date.now()) return { skipped: true, message: '다른 가져오기가 진행 중입니다. 잠시 후 다시 눌러주세요.' };
  await sb(env, '/rest/v1/erp_link_state?id=eq.1', { method: 'PATCH', body: { running_until: new Date(Date.now() + 120e3).toISOString() } });
  const sum = { 새기록: 0, 반영: 0, 확인필요: 0, 이미있음: 0, 넘김: 0, 취소됨: 0 };
  try {
    const [items, moves, apps] = await Promise.all([
      req(env, '/rest/v1/supply_items?select=id,name,item_group,size&order=id'),
      req(env, '/rest/v1/supply_moves?select=id,item_id,quantity,person,moved_on,deleted_at&move_type=eq.' + q('지급') + '&order=id'),
      req(env, '/rest/v1/work_applications?select=id,worker_name,application_type,start_date,end_date,start_time,end_time,leave_days,status,is_deleted&application_type=in.(' + [...LEAVE_TYPES, ...WORK_TYPES].map(t => '"' + t + '"').join(',') + ')&order=id')
    ]);
    const [emps, maps, existing] = await Promise.all([
      must(sb(env, '/rest/v1/sewon_employees?select=id,name,site,department,employment_status,termination_date'), '직원 조회 실패'),
      must(sb(env, '/rest/v1/erp_link_name_map?select=source_name,employee_id&source=eq.' + q(LINK_SOURCE)), '이름 짝 조회 실패'),
      must(sb(env, '/rest/v1/erp_link_records?select=*&source=eq.' + q(LINK_SOURCE)), '연동 기록 조회 실패')
    ]);
    const nameMap = new Map(maps.map(m => [nameKey(m.source_name), m.employee_id]));
    const plan = await loadPlan(env);
    const have = new Map(existing.map(r => [r.kind + ':' + r.source_id, r]));
    const itemById = new Map(items.map(i => [i.id, i]));

    const handle = async (rec, cancelled, cancelWhy) => {
      const old = have.get(rec.kind + ':' + rec.source_id);
      if (old) {
        if (cancelled) {
          if (['반영', '이미있음'].includes(old.result)) { plan.recs.push({ ...old, result: '취소됨', reason: cancelWhy + ' · ERP 기록은 그대로 두었으니 직접 확인해주세요' }); sum.취소됨++; }
          else if (old.result === '확인필요') { plan.recs.push({ ...old, result: '넘김', reason: cancelWhy }); sum.넘김++; }
          return;
        }
        if (old.result !== '확인필요') return; // 이미 처리된 건은 다시 건드리지 않음
        rec = { ...old, ...rec, id: old.id };
      } else {
        if (cancelled) return; // 처리 전에 취소된 건은 기록하지 않음
        sum.새기록++;
      }
      if (rec.kind === '피복' && !rec.item) { rec.result = '넘김'; rec.reason = '피복 품목 아님'; plan.recs.push(rec); sum.넘김++; return; }
      const m = matchPerson(rec.person, emps, nameMap, rec.source_date);
      if (!m.emp) { if (old && old.reason === m.reason) return; rec.result = '확인필요'; rec.reason = m.reason; rec.employee_id = null; plan.recs.push(rec); if (!old) sum.확인필요++; return; }
      rec.employee_id = m.emp.id;
      const r = decide(plan, rec, m.emp);
      Object.assign(rec, r); plan.recs.push(rec); sum[r.result]++;
    };

    for (const mv of moves) {
      const it = itemById.get(mv.item_id) || {};
      const label = [it.item_group || it.name || '품목#' + mv.item_id, it.size].filter(Boolean).join(' ');
      await handle({ kind: '피복', source_id: mv.id, source_date: mv.moved_on, person: mv.person, content: `${label} × ${mv.quantity}`, item: linkItem(it.item_group || it.name), size: it.size || null }, !!mv.deleted_at, '가나안요청에서 지급 기록이 지워짐');
    }
    for (const a of apps) {
      const ok = a.status === '승인' && !a.is_deleted;
      const range = a.end_date && a.end_date !== a.start_date ? `${mmdd(a.start_date)}~${mmdd(a.end_date)}` : mmdd(a.start_date);
      if (WORK_TYPES.includes(a.application_type)) {
        const time = a.start_time || a.end_time ? ` ${hhmm(a.start_time)}~${hhmm(a.end_time)}` : '';
        const wrec = { kind: '근무', source_id: a.id, source_date: a.start_date, person: a.worker_name, content: `${a.application_type}${time} (${range})`, leave_type: a.application_type, start_date: a.start_date, end_date: a.end_date || a.start_date, leave_days: null, start_time: a.start_time || null, end_time: a.end_time || null };
        if (!ok && !have.has('근무:' + a.id)) continue;
        await handle(wrec, !ok, a.is_deleted ? '가나안요청에서 신청이 지워짐' : `가나안요청에서 '${a.status}'로 바뀜`);
        continue;
      }
      const days = leaveDays(a);
      const rec = { kind: '연차', source_id: a.id, source_date: a.start_date, person: a.worker_name, content: `${a.application_type}${a.application_type === '연차' ? ' ' + days + '일' : ''} (${range})`, leave_type: a.application_type, start_date: a.start_date, end_date: a.end_date || a.start_date, leave_days: days };
      if (!ok && !have.has('연차:' + a.id)) continue; // 승인 전이면 기다림
      await handle(rec, !ok, a.is_deleted ? '가나안요청에서 신청이 지워짐' : `가나안요청에서 '${a.status}'로 바뀜`);
    }
    await commitPlan(env, plan);
    const msg = Object.entries(sum).filter(([, v]) => v).map(([k, v]) => k + ' ' + v).join(', ') || '새 기록 없음';
    await sb(env, '/rest/v1/erp_link_state?id=eq.1', { method: 'PATCH', body: { last_run_at: new Date().toISOString(), last_ok: true, last_message: `${who} · ${msg}`, running_until: null } });
    return { ok: true, summary: sum, message: msg };
  } catch (e) {
    await sb(env, '/rest/v1/erp_link_state?id=eq.1', { method: 'PATCH', body: { last_run_at: new Date().toISOString(), last_ok: false, last_message: `${who} · ${e.message}`.slice(0, 300), running_until: null } });
    throw e;
  }
}

export async function handleLink(env, path, b) {
  if (path === '/api/link/run') return runLink(env, '버튼');
  if (path === '/api/link/status') {
    const since = ymd(new Date(Date.now() - 62 * 864e5));
    const [st, open, recent] = await Promise.all([
      must(sb(env, '/rest/v1/erp_link_state?select=last_run_at,last_ok,last_message&id=eq.1'), '연동 표가 없습니다. v024 SQL을 먼저 실행하세요.'),
      must(sb(env, '/rest/v1/erp_link_records?select=*&result=in.(확인필요,취소됨)&order=source_date.desc&limit=300'), '연동 기록 조회 실패'),
      must(sb(env, `/rest/v1/erp_link_records?select=*&source_date=gte.${since}&order=source_date.desc,id.desc&limit=500`), '연동 기록 조회 실패')
    ]);
    return { state: st[0] || null, configured: !!(env.REQ_SUPABASE_URL && env.REQ_SUPABASE_KEY), open, recent };
  }
  const id = Number(b.id);
  const rec = Number.isInteger(id) ? (await must(sb(env, '/rest/v1/erp_link_records?select=*&id=eq.' + id), '연동 기록 조회 실패'))[0] : null;
  if (!rec) throw new ApiError('기록을 찾을 수 없습니다.', 404);
  if (path === '/api/link/resolve') {
    if (rec.result !== '확인필요') throw new ApiError('이미 처리된 기록입니다.', 409);
    const emp = (await must(sb(env, '/rest/v1/sewon_employees?select=id,name,site&id=eq.' + q(String(b.employee_id || ''))), '직원 조회 실패'))[0];
    if (!emp) throw new ApiError('직원을 골라주세요.');
    if (b.remember !== false && nameKey(rec.person)) await must(sb(env, '/rest/v1/erp_link_name_map?on_conflict=source,source_name', { method: 'POST', body: { source: LINK_SOURCE, source_name: nameKey(rec.person), employee_id: emp.id }, headers: { prefer: 'resolution=merge-duplicates,return=minimal' } }), '이름 짝 저장 실패');
    const plan = await loadPlan(env, emp.id);
    const r = decide(plan, rec, emp);
    plan.recs.push({ ...rec, employee_id: emp.id, ...r });
    await commitPlan(env, plan);
    return { ok: true, result: r.result, reason: r.reason };
  }
  if (path === '/api/link/skip') {
    if (rec.result !== '확인필요') throw new ApiError('이미 처리된 기록입니다.', 409);
    await commitPlan(env, { ...newPlan(new Map(), new Map()), recs: [{ ...rec, result: '넘김', reason: '관리자가 넘김' }] });
    return { ok: true };
  }
  if (path === '/api/link/ack') {
    if (rec.result !== '취소됨') throw new ApiError('확인할 기록이 아닙니다.', 409);
    await commitPlan(env, { ...newPlan(new Map(), new Map()), recs: [{ ...rec, result: '취소확인', reason: (rec.reason || '').split(' · ')[0] + ' · 관리자 확인함' }] });
    return { ok: true };
  }
  throw new ApiError('없는 요청입니다.', 404);
}

// ───────────────────────── v248 · 가나안요청에서 본인 특근·연차 보기 ─────────────────────────
// 가나안요청 서버(Edge Function worker-auth)가 로그인한 직원을 확인한 뒤 이 주소로 물어봅니다. 휴대폰 화면에서 바로 부르지 않습니다.
// 읽기만 하고, 그 한 사람의 연차·특근·조출·잔업만 보냅니다. (수당 금액·결근·메모·주민번호·연락처는 안 보냄)
const isoP = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? [+m[1], +m[2], +m[3]] : null; };
const isoU = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const addMon = (s, n) => { const [y, m, d] = isoP(s), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate(); return isoU(y, m - 1 + n, Math.min(d, last)); };
const addYr = (s, n) => addMon(s, n * 12);
const nextIso = (s, n = 1) => { const [y, m, d] = isoP(s); return isoU(y, m - 1, d + n); };
const r1 = v => Math.round(v * 10) / 10;
const siteOfEmp = e => e.site || '세원';

// 결근한 날 (public/app.js 의 absenceDaysForEmployee 와 같은 규칙)
function absentDays(emp, emps, events) {
  const out = new Set(), nm = x => String(x.name || '').replace(/\s/g, '');
  for (const ev of events) {
    if (ev.event_type !== '결근' || !isoP(ev.start_date)) continue;
    let ids;
    if (ev.employee_id) ids = [String(ev.employee_id)];
    else {
      const t = String(ev.title || '').replace(/\s/g, '');
      const hit = emps.filter(x => nm(x).length > 1 && t.includes(nm(x)) && (!ev.site || ev.site === '전체' || siteOfEmp(x) === ev.site));
      ids = hit.filter(x => !hit.some(y => y !== x && nm(y).includes(nm(x)))).map(x => String(x.id));
    }
    if (!ids.includes(String(emp.id))) continue;
    const all = [], end = ev.end_date || ev.start_date;
    for (let d = ev.start_date; d <= end; d = nextIso(d)) all.push([d, new Date(d + 'T00:00:00Z').getUTCDay() % 6 === 0]);
    const week = all.filter(x => !x[1]);
    (week.length ? week : all).forEach(x => out.add(x[0]));
  }
  return [...out];
}

// 연차 발생·사용·잔여. public/app.js 의 annualLeaveInfoForEmployee 와 같은 규칙 → 그쪽 연차 규칙을 바꾸면 여기도 같이 바꿀 것
export function leaveSummary(emp, emps, events, contracts, asOf) {
  const hire = emp.hire_date;
  if (!isoP(hire)) return null;
  let years = 0, start = hire, end = addYr(hire, 1), granted = 0;
  if (asOf >= hire) {
    years = Math.max(0, +asOf.slice(0, 4) - +hire.slice(0, 4));
    if (years && addYr(hire, years) > asOf) years--;
    if (years < 1) {
      const absent = absentDays(emp, emps, events);
      for (let m = 1; m <= 11; m++) {
        const from = addMon(hire, m - 1), date = addMon(hire, m);
        if (date > asOf) break;
        if (!absent.some(d => d >= from && d < date)) granted++;
      }
    } else {
      granted = Math.min(25, 15 + Math.floor((years - 1) / 2));
      const first = addYr(hire, 1);
      let re = contracts.filter(c => String(c.employee_id) === String(emp.id) && c.contract_end_date && c.contract_start_date >= first && c.contract_start_date <= asOf).map(c => c.contract_start_date).sort().at(-1);
      if (re) { while (addYr(re, 1) <= asOf) re = addYr(re, 1); start = re; end = addYr(re, 1); }
      else { start = addYr(hire, years); end = addYr(hire, years + 1); }
    }
  }
  const ov = emp.annual_leave_granted_override;
  if (emp.annual_leave_override_period_start === start && ov !== null && ov !== undefined && Number.isFinite(Number(ov)) && Number(ov) >= 0) granted = Number(ov);
  const pos = v => Number(v) > 0 && Number.isFinite(Number(v)) ? Number(v) : 0;
  const carryover = years >= 1 ? r1(pos(emp.annual_leave_unused_days) + pos(emp.annual_leave_carryover_days)) : 0;
  const last = nextIso(end, -1);
  let used = 0;
  for (const ev of events) if (ev.event_type === '연차' && String(ev.employee_id || '') === String(emp.id) && ev.start_date >= start && ev.start_date <= last) used += Number(ev.leave_days || 1) || 0;
  used = r1(used); granted = r1(granted);
  const total = r1(granted + carryover);
  return { period_start: start, period_end: last, granted, carryover, total, used, remaining: r1(total - used) };
}

function myEvent(ev) {
  const title = String(ev.title || ''), memo = String(ev.memo || '');
  const o = { type: ev.event_type, start_date: ev.start_date, end_date: ev.end_date || ev.start_date };
  if (ev.event_type === '연차') {
    o.days = Number(ev.leave_days || 1) || 0;
    if (o.days === 0.5) { const h = title.match(/(오전|오후)\s*반차/); o.type = h ? h[1] + ' 반차' : '반차'; }
    if (/^\[기존 연차대장/.test(memo)) o.month_only = true; // 예전 연차대장에서 옮긴 것: 날짜가 아니라 '그 달'만 맞음
  } else {
    const t = title.match(/(\d{1,2}:\d{2})?\s*~\s*(\d{1,2}:\d{2})?/);
    if (t && t[1]) o.start_time = t[1].padStart(5, '0');
    if (t && t[2]) o.end_time = t[2].padStart(5, '0');
  }
  const r = memo.match(/^가나안요청 승인 #(\S+)/); if (r) o.request_id = r[1];
  return o;
}

export async function reqMy(req, env) {
  if (!env.REQ_LINK_KEY || env.REQ_LINK_KEY.length < 32) throw new ApiError('ERP에 연결 열쇠(REQ_LINK_KEY)가 아직 없습니다.', 503);
  if (!(await sameText(req.headers.get('x-link-key') || '', env.REQ_LINK_KEY))) throw new ApiError('연결 열쇠가 맞지 않습니다.', 403);
  const b = await readJson(req), name = cleanName(b.name), today = ymd(new Date());
  if (!name) throw new ApiError('이름이 없습니다.');
  const month = b.month === undefined || b.month === null ? today.slice(0, 7) : b.month;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError('달은 2026-01 처럼 보내주세요.');
  const none = reason => ({ ok: true, matched: false, reason, month, leave: null, leave_used: [], events: [] });
  const [emps, maps] = await Promise.all([
    allRows(env, '/rest/v1/sewon_employees?select=id,name,site,hire_date,employment_status,termination_date,annual_leave_override_period_start,annual_leave_granted_override,annual_leave_unused_days,annual_leave_carryover_days&order=id', '직원 조회 실패'),
    must(sb(env, '/rest/v1/erp_link_name_map?select=source_name,employee_id&source=eq.' + q(LINK_SOURCE)), '이름 짝 조회 실패')
  ]);
  // 남의 자료가 보이지 않게: 관리자가 짝지은 직원, 아니면 재직자 중 이름이 딱 한 명이고 대한전선일 때만
  const working = e => e.termination_date ? e.termination_date > today : e.employment_status !== '퇴사';
  const k = nameKey(name), map = maps.find(m => nameKey(m.source_name) === k);
  let emp;
  if (map) { emp = emps.find(e => e.id === map.employee_id); if (!emp || !working(emp)) return none('재직 중인 직원이 아님'); }
  else {
    const same = emps.filter(e => nameKey(e.name) === k && working(e));
    if (same.length > 1) return none(`같은 이름 ${same.length}명`);
    if (!same.length || same[0].site !== '대한전선') return none('ERP 대한전선 직원에 없음');
    emp = same[0];
  }
  const id = q(emp.id);
  const [mine, loose, contracts] = await Promise.all([
    allRows(env, '/rest/v1/sewon_calendar_events?select=event_type,title,start_date,end_date,leave_days,memo,employee_id,site&employee_id=eq.' + id + '&event_type=in.(' + ['연차', '결근', ...WORK_TYPES].map(q).join(',') + ')&order=start_date,id', '달력 조회 실패'),
    allRows(env, '/rest/v1/sewon_calendar_events?select=event_type,title,start_date,end_date,employee_id,site&employee_id=is.null&event_type=eq.' + q('결근') + '&order=start_date,id', '달력 조회 실패'),
    must(sb(env, '/rest/v1/sewon_contract_history?select=employee_id,contract_start_date,contract_end_date&employee_id=eq.' + id), '계약 조회 실패')
  ]);
  const leave = leaveSummary(emp, emps, [...mine, ...loose], contracts, today);
  const from = month + '-01', to = nextIso(addMon(from, 1), -1);
  const show = mine.filter(e => e.event_type !== '결근' && isoP(e.start_date));
  return {
    ok: true, matched: true, month, as_of: today, leave,
    leave_used: leave ? show.filter(e => e.event_type === '연차' && e.start_date >= leave.period_start && e.start_date <= leave.period_end).map(myEvent) : [],
    events: show.filter(e => e.start_date <= to && (e.end_date || e.start_date) >= from).map(myEvent)
  };
}
async function allRows(env, path, msg) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = await must(sb(env, path, { headers: { 'range-unit': 'items', range: `${from}-${from + 999}` } }), msg);
    out.push(...rows); if (rows.length < 1000) return out;
  }
}
