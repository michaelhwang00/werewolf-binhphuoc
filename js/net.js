/* Kết nối máy chủ: gọi hàm "masoi" và nhận tin đẩy qua Supabase Realtime */
import { RealtimeClient } from './vendor/realtime.js';
import { SUPABASE_URL, SUPABASE_KEY, REGION } from '../config.js';

const BASE = String(SUPABASE_URL || '').trim().replace(/\/+$/, '');
const KEY = String(SUPABASE_KEY || '').trim();

/** Kiểm tra config.js. Trả về câu báo lỗi, hoặc '' nếu ổn. */
export function configProblem() {
  let secret = KEY.startsWith('sb_secret_');
  try { secret = secret || JSON.parse(atob(KEY.split('.')[1])).role === 'service_role'; } catch { /* không phải khóa kiểu cũ */ }
  if (secret) return 'config.js đang chứa khóa BÍ MẬT. Hãy thay bằng khóa công khai (sb_publishable_...), rồi vào Supabase đổi khóa bí mật này vì nó đã bị lộ.';
  if (!/^https?:\/\/[^\s/]+$/.test(BASE) || /xxxx/.test(BASE + KEY) || !KEY) return 'Chưa điền địa chỉ và khóa Supabase trong file config.js. Xem README.md, bước 1.';
  return '';
}

/* Giờ máy chủ trừ giờ máy này, để mọi điện thoại đếm ngược giống nhau */
let skew = 0;
export const serverNow = () => Date.now() + skew;

/** Gọi máy chủ. Lỗi mạng thì ném ngoại lệ, lỗi luật chơi thì nằm trong d.err. */
export async function call(body) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15000), sent = Date.now();
  try {
    const r = await fetch(BASE + '/functions/v1/masoi', {
      method: 'POST', signal: stop.signal, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', apikey: KEY, ...(REGION ? { 'x-region': REGION } : {}) }
    });
    const d = await r.json().catch(() => null);
    if (r.status === 404) return { err: 'Supabase chưa có hàm tên "masoi". Xem README.md, bước 3.' };
    if (r.status === 401) return { err: 'Khóa trong config.js không đúng với project này. Xem README.md, bước 1.' };
    if (!d || r.status >= 500) throw new Error(d?.err || 'HTTP ' + r.status);
    if (d.now) skew = d.now - (sent + Date.now()) / 2;
    return d;
  } finally { clearTimeout(timer); }
}

/* ---------- Tin đẩy ---------- */
let client = null, joined = false, since = 0, current = null;
export const isLive = () => joined;

/**
 * Mở kênh riêng của mình. ch là tên kênh ngẫu nhiên do máy chủ cấp.
 * on.view(payload), on.gone(payload), on.state(đang nối được hay không)
 */
export function listen(ch, on) {
  hangUp();
  current = { ch, on }; since = Date.now();
  const mine = client = new RealtimeClient(BASE.replace(/^http/, 'ws') + '/realtime/v1', {
    params: { apikey: KEY }, accessToken: async () => KEY, heartbeatIntervalMs: 20000,
    reconnectAfterMs: (n) => [300, 1000, 2000, 4000][n - 1] || 6000
  });
  const guard = (f) => (m) => { if (client === mine) f(m); };
  mine.channel('ms-' + ch, { config: { broadcast: { self: false }, private: false } })
    .on('broadcast', { event: 'view' }, guard((m) => on.view(m.payload)))
    .on('broadcast', { event: 'gone' }, guard((m) => on.gone(m.payload)))
    .subscribe(guard((status) => {
      const was = joined;
      joined = status === 'SUBSCRIBED'; since = Date.now();
      if (joined || was) on.state(joined);
    }));
}
export function hangUp() {
  const old = client;
  client = null; joined = false; current = null;
  if (old) { try { old.removeAllChannels(); old.disconnect(); } catch { /* đã đóng */ } }
}
/** Nối lại từ đầu nếu kênh đứt quá lâu. force: nối lại dù đang tưởng là còn nối (sau khi điện thoại ngủ). */
export function revive(ms, force) {
  if (current && (force || (!joined && Date.now() - since > ms))) listen(current.ch, current.on);
}
