// @ts-nocheck - viết bằng JavaScript thuần để dán thẳng vào trình soạn thảo của Supabase
/**
 * MA SÓI BÌNH PHƯỚC - máy chủ
 * Supabase Edge Function, tên hàm phải đúng là: masoi
 *
 * Mọi luật chơi, vai trò và kiểm phiếu nằm ở đây. Trình duyệt chỉ nhận đúng phần người đó được biết,
 * nên bật F12 cũng không xem được vai của người khác.
 *
 * Mỗi lần có người thao tác:
 *   1. đọc phòng, tính trạng thái mới
 *   2. ghi lại; nếu có người khác vừa ghi trước thì tính lại trên bản mới nhất
 *   3. đẩy góc nhìn riêng tới từng người qua Realtime, mỗi người một kênh có tên ngẫu nhiên
 */

const MAX_PLAYERS = 16;
const MIN_PLAYERS = 5;

/* side: phe thắng cùng; w: trọng số để ước lượng cân bằng (dương là lợi cho Dân); max: số lá tối đa.
   Phần mô tả vai cho người chơi đọc nằm ở js/roles.js. */
const ROLES = {
  villager: { name: 'Dân Làng', side: 'village', w: 1, max: 16 },
  seer: { name: 'Tiên Tri', side: 'village', w: 7, max: 1 },
  guard: { name: 'Bảo Vệ', side: 'village', w: 3, max: 1 },
  witch: { name: 'Phù Thủy', side: 'village', w: 4, max: 1 },
  hunter: { name: 'Thợ Săn', side: 'village', w: 3, max: 1 },
  cupid: { name: 'Thần Tình Yêu', side: 'village', w: -3, max: 1 },
  elder: { name: 'Già Làng', side: 'village', w: 2, max: 1 },
  fool: { name: 'Chàng Ngốc', side: 'village', w: 2, max: 1 },
  cursed: { name: 'Bán Sói', side: 'village', w: -3, max: 1 },
  wolf: { name: 'Ma Sói', side: 'wolf', w: -6, max: 6 },
  cub: { name: 'Sói Con', side: 'wolf', w: -8, max: 1 },
  minion: { name: 'Kẻ Phản Bội', side: 'wolf', w: -6, max: 1 },
  jester: { name: 'Chú Hề', side: 'jester', w: -2, max: 1 }
};
const ROLE_ORDER = ['wolf', 'cub', 'minion', 'seer', 'guard', 'witch', 'hunter', 'cupid', 'elder', 'fool', 'cursed', 'jester', 'villager'];

/* Tinh chỉnh theo nhóm */
const LEVELS = {
  easy: { calm: true, reveal: 'role', trial: true, tie: 'none', openVote: true, guardRepeat: true },
  mid: { calm: false, reveal: 'role', trial: true, tie: 'revote', openVote: true, guardRepeat: false },
  wild: { calm: false, reveal: 'team', trial: true, tie: 'revote', openVote: true, guardRepeat: false }
};
const PACES = {
  fast: { tNight: 30, tWitch: 20, tDay: 120, tVote: 30, tDefense: 20, tVerdict: 15, tHunter: 15 },
  mid: { tNight: 45, tWitch: 30, tDay: 240, tVote: 45, tDefense: 30, tVerdict: 20, tHunter: 20 },
  slow: { tNight: 75, tWitch: 45, tDay: 420, tVote: 60, tDefense: 60, tVerdict: 30, tHunter: 30 }
};
const LIMITS = { tNight: [15, 180], tWitch: [15, 120], tDay: [30, 900], tVote: [15, 180], tDefense: [10, 180], tVerdict: [10, 120], tHunter: [10, 90] };

/* ===================== TIỆN ÍCH ===================== */

/** Lỗi do người chơi, hiện nguyên văn trên màn hình. gone: phải thoát khỏi phòng. */
function fail(msg, gone = false) {
  throw Object.assign(new Error(msg), { user: true, gone });
}
function rnd(n) { return Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296 * n); }
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const pickOne = (a) => a[rnd(a.length)];
const list = (v) => [].concat(v ?? []);
/** Bỏ ký tự điều khiển và nửa emoji bị cắt, cắt theo ký tự chứ không theo byte. */
function cleanText(t, max) {
  return [...String(t ?? '').replace(/\p{Cs}/gu, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
}
function cleanName(n) {
  n = cleanText(String(n ?? '').normalize('NFC').replace(/[<>"&\\]/g, ''), 18);
  if (!n) fail('Bạn chưa nhập tên.');
  return n;
}
function cleanPin(p) {
  if (!/^\d{4}$/.test(String(p ?? ''))) fail('Mã PIN gồm đúng 4 chữ số.');
  return String(p);
}
function cleanCode(c) {
  c = String(c ?? '').trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(c)) fail('Mã phòng gồm 4 chữ cái.', true);
  return c;
}

/* ===================== PHÒNG VÀ NGƯỜI CHƠI ===================== */

const seats = (s) => s.players.filter((p) => !p.mod);
const alive = (s) => s.players.filter((p) => !p.mod && p.alive);
const byId = (s, id) => s.players.find((p) => p.id === id);
const isWolf = (p) => p.role === 'wolf' || p.role === 'cub';
const inGame = (s) => s.phase !== 'lobby' && s.phase !== 'end';

function newPlayer(s, name, pin, bot) {
  return {
    id: 'p' + (++s.seq), name, pin: pin || '', bot: bot ? 1 : 0,
    token: bot ? '' : crypto.randomUUID(), // chứng minh "tôi là người này" khi gọi máy chủ
    ch: bot ? '' : crypto.randomUUID(),    // tên kênh Realtime riêng, chỉ người này biết
    wins: 0, games: 0, alive: true, role: ''
  };
}

function newRoom(code, name, pin, mod) {
  const s = {
    code, seq: 0, phase: 'lobby', pid: 0, night: 0, startAt: Date.now(), endsAt: 0, paused: 0,
    set: { level: 'mid', pace: 'mid', auto: true, shrink: true, guardSelf: true, deadSee: true, ...LEVELS.mid, ...PACES.mid },
    players: [], custom: false, deck: {}, acts: {}, log: [], chat: [], bad: {}, gameNo: 0
  };
  const p = newPlayer(s, name, pin);
  p.host = 1; p.mod = mod ? 1 : 0;
  s.players.push(p);
  fixDeck(s);
  return s;
}

function auth(s, token) {
  const me = token ? s.players.find((p) => p.token === token) : null;
  if (!me) fail('Bạn không còn trong phòng này.', true);
  return me;
}

/** Vào phòng, hoặc vào lại bằng đúng tên và PIN. Trả về lỗi thay vì ném để số lần sai PIN vẫn được ghi. */
function joinRoom(s, name, pin) {
  const low = name.toLowerCase();
  let p = s.players.find((x) => x.name.toLowerCase() === low);
  if (p) {
    if (p.bot) fail('Tên này đang là của người máy, bạn chọn tên khác nhé.');
    const b = s.bad[p.id] || { n: 0, t: 0 };
    if (b.n >= 5 && Date.now() - b.t < 60000) fail('Sai PIN nhiều lần. Bạn đợi 1 phút rồi thử lại.');
    if (p.pin !== pin) {
      s.bad[p.id] = { n: b.n >= 5 ? 1 : b.n + 1, t: Date.now() };
      return { err: 'Tên này đã có trong phòng. Nếu là bạn, hãy nhập đúng PIN cũ. Nếu không, chọn tên khác.' };
    }
    delete s.bad[p.id];
    if (p.ch) goodbye(s, p.ch, 'Bạn vừa vào phòng này trên một máy khác.');
    p.token = crypto.randomUUID(); p.ch = crypto.randomUUID();
    if (p.left) p.back = 1; // đã rời trận thì chỉ xem tiếp, ván sau chơi lại
  } else {
    if (s.phase !== 'lobby') fail('Ván đang diễn ra. Bạn chờ ván sau rồi vào nhé.');
    if (seats(s).length >= MAX_PLAYERS) fail('Phòng đã đủ ' + MAX_PLAYERS + ' người chơi.');
    p = newPlayer(s, name, pin);
    s.players.push(p);
    fixDeck(s);
  }
  return { p };
}

/** Báo cho một máy biết nó không còn trong phòng. Danh sách này chỉ dùng để gửi, không lưu lại. */
function goodbye(s, ch, msg) { (s.bye = s.bye || []).push({ ch, msg }); }

function giveHost(s, p) {
  s.players.forEach((x) => {
    if (x.host && x !== p) { x.host = 0; if (s.phase === 'lobby' && x.mod) { x.mod = 0; p.mod = 1; } }
  });
  p.host = 1;
  if (inGame(s) && !p.mod) {
    s.set.auto = true; // chủ phòng mới đang chơi nên hệ thống tự cầm nhịp
    if (!s.paused && s.endsAt < Date.now()) s.endsAt = Date.now() + 5000;
  }
  fixDeck(s);
}

function removePlayer(s, p) {
  if (!inGame(s) || p.mod) {
    s.players = s.players.filter((x) => x !== p);
    fixDeck(s);
    return;
  }
  p.left = 1; p.back = 0; p.token = p.ch = '';
  const shooting = s.phase === 'hunter' && s.hunt[0] === p.id;
  s.hunt = s.hunt.filter((id) => id !== p.id);
  if (shooting) return settle(s, s.after);
  if (!p.alive) return;
  const before = alive(s);
  s.huntSkip = p.id;
  kill(s, p, 'left');
  delete s.huntSkip;
  delete s.acts[p.id];
  before.forEach((x) => { if (!x.alive && x !== p) log(s, x.name + ' ra đi theo người yêu' + tag(s, x) + '.'); });
  if ((s.phase === 'defense' || s.phase === 'verdict') && !byId(s, s.accused).alive) {
    return news(s, 'lynch', [byId(s, s.accused).name + ' không còn trong ván nên phiên xử kết thúc.'], 'night');
  }
  if (s.phase !== 'news' && s.phase !== 'hunter') { const w = winner(s); if (w) return finish(s, w); }
  // Ai lỡ chọn người vừa rời trận thì được chọn lại (trừ Tiên Tri và Thần Tình Yêu, vì đã biết kết quả)
  if (s.phase === 'night' || s.phase === 'vote') {
    const again = alive(s).filter((x) => !['seer', 'cupid'].includes(s.phase === 'night' && kind(s, x)) && list(s.acts[x.id]).some((id) => byId(s, id)?.alive === false));
    again.forEach((x) => { delete s.acts[x.id]; });
    botsAct(s, again);
  }
}

/* ===================== BỘ VAI ===================== */

/** Bộ vai gợi ý theo số người và độ quen trò của nhóm. */
function suggestDeck(n, level) {
  const d = {};
  let w = n < 7 ? 1 : n < 11 ? 2 : n < 15 || level === 'wild' ? 3 : 4, add;
  if (level === 'easy') add = [[5, 'seer'], [7, 'guard'], [9, 'hunter'], [11, 'witch'], [15, 'elder']];
  else if (level === 'mid') add = [[5, 'seer'], [6, 'guard'], [8, 'witch'], [9, 'cupid'], [10, 'hunter'], [12, 'elder'], [14, 'fool'], [16, 'cursed']];
  else {
    add = [[5, 'seer'], [6, 'jester'], [7, 'witch'], [8, 'cupid'], [8, 'guard'], [10, 'hunter'], [11, 'elder'], [13, 'fool'], [14, 'cursed']];
    if (n >= 9) { d.cub = 1; w--; }
    if (n >= 13) { d.minion = 1; w--; }
  }
  d.wolf = w;
  add.forEach(([min, r]) => { if (n >= min) d[r] = 1; });
  return d;
}

/** Dân Làng luôn tự lấp số ghế còn lại. */
function fixDeck(s) {
  if (s.phase !== 'lobby') return;
  const n = seats(s).length;
  if (!s.custom) s.deck = suggestDeck(Math.max(n, MIN_PLAYERS), s.set.level);
  let sum = 0;
  ROLE_ORDER.forEach((r) => { if (r !== 'villager') sum += s.deck[r] || 0; });
  s.deck.villager = (s.custom ? n : Math.max(n, MIN_PLAYERS)) - sum;
}

const balance = (deck) => ROLE_ORDER.reduce((t, r) => t + Math.max(0, deck[r] || 0) * ROLES[r].w, 0);

function deckProblem(s) {
  const n = seats(s).length, d = s.deck, w = (d.wolf || 0) + (d.cub || 0);
  if (n < MIN_PLAYERS) return 'Cần thêm ' + (MIN_PLAYERS - n) + ' người nữa mới bắt đầu được.';
  if (d.villager < 0) return 'Đang có nhiều vai hơn số người. Bỏ bớt ' + (-d.villager) + ' vai.';
  if (!w) return 'Cần ít nhất 1 Ma Sói.';
  if (w * 2 >= n) return 'Quá nhiều Sói: Sói phải ít hơn một nửa số người.';
  return '';
}

/* ===================== VÒNG CHƠI ===================== */

function startGame(s) {
  fixDeck(s);
  const bad = deckProblem(s);
  if (bad) fail(bad);
  const cards = [];
  ROLE_ORDER.forEach((r) => { for (let i = 0; i < (s.deck[r] || 0); i++) cards.push(r); });
  shuffle(cards);
  seats(s).forEach((p, i) => {
    Object.assign(p, { role: cards[i], orig: cards[i], alive: true, notes: [], hits: 0, lastGuard: '', shown: 0, noVote: 0, win: 0, cause: '', left: 0, back: 0 });
    p.lives = p.role === 'elder' ? 2 : 1;
    p.heal = p.poison = p.role === 'witch' ? 1 : 0;
  });
  Object.assign(s, { night: 0, log: [], chat: [], lovers: [], hunt: [], winner: '', jesterWin: 0, cubRage: 0, nt: {}, accused: '', revote: null, voteNote: null, news: null });
  s.gameNo++;
  s.size = seats(s).length;
  phase(s, 'reveal', 45);
}

function toLobby(s) {
  Object.assign(s, { phase: 'lobby', endsAt: 0, paused: 0, acts: {}, chat: [], news: null });
  s.pid++;
  s.players = s.players.filter((p) => !p.left || p.back);
  s.players.forEach((p) => Object.assign(p, { role: '', orig: '', alive: true, notes: [], shown: 0, noVote: 0, left: 0, back: 0 }));
  fixDeck(s);
}

function phase(s, name, secs) {
  s.phase = name; s.pid++; s.acts = {}; s.paused = 0; s.held = 0;
  s.startAt = Date.now(); s.endsAt = s.startAt + secs * 1000;
  botsAct(s);
}

/** secret: chỉ quản trò, người đã bị loại (nếu cho phép) và mọi người lúc hết ván mới xem được. */
function log(s, text, secret) {
  s.log.push({ n: s.night, d: s.phase === 'night' || s.phase === 'witch' ? 0 : 1, t: text, s: secret ? 1 : 0 });
}

function news(s, kind, lines, after) {
  s.news = { kind, lines };
  s.after = after;
  phase(s, 'news', 7 + 2 * lines.length);
}

const calm = (s) => !!s.set.calm && s.night === 1;
const activeWitch = (s) => alive(s).filter((p) => p.role === 'witch' && (p.heal || p.poison));

/** Mọi người trong pha này đã xong phần mình chưa? */
function progress(s, now) {
  const a = alive(s);
  let who;
  switch (s.phase) {
    case 'reveal': who = seats(s); break;
    case 'night': who = a; break;
    case 'witch': who = activeWitch(s); break;
    case 'hunter': who = [byId(s, s.hunt[0])]; break;
    case 'vote': who = a.filter((p) => !p.noVote); break;
    case 'defense': who = [byId(s, s.accused)]; break;
    case 'verdict': who = a.filter((p) => !p.noVote && p.id !== s.accused); break;
    case 'day': who = a.filter((p) => !p.bot); break;
    default: return null;
  }
  who = who.filter((p) => p && !p.left);
  const done = who.filter((p) => s.acts[p.id] !== undefined).length;
  let all = who.length > 0 && done >= who.length;
  if (s.phase === 'day') all = done > who.length / 2 || !who.length;
  // Không còn Phù Thủy thì giả vờ có người đang suy nghĩ, để không ai đoán được qua đồng hồ
  if (s.phase === 'witch' && !who.length) all = now >= s.fakeAt;
  if (s.phase === 'night' && all && !calm(s)) { // bầy Sói phải thống nhất
    all = new Set(a.filter(isWolf).map((p) => list(s.acts[p.id]).sort().join())).size <= 1;
  }
  return { done, of: who.length, all };
}

function wantShort(s, now) {
  if (!s.set.auto || s.paused || s.held || !inGame(s)) return false;
  if (s.endsAt - now <= 3000 || now - s.startAt < 5000) return false;
  const p = progress(s, now);
  return !!(p && p.all);
}
function needTick(s, now) {
  if (!inGame(s) || s.paused || !s.set.auto) return false;
  return now >= s.endsAt || wantShort(s, now);
}
/** Không có tiến trình nền: máy nào thấy hết giờ trước thì báo, máy chủ kiểm tra lại rồi đẩy ván đi tiếp. */
function tick(s) {
  const now = Date.now();
  if (!needTick(s, now)) return false;
  if (now >= s.endsAt) next(s); else s.endsAt = now + 3000;
  return true;
}
/** Lúc nào các máy nên báo lại. -1: báo định kỳ (đêm khuya, để không lộ Phù Thủy còn hay đã chết). */
function wakeAt(s, now) {
  if (!inGame(s) || s.paused || !s.set.auto) return 0;
  if (s.phase === 'witch' && s.endsAt - now > 3000) return -1;
  const p = progress(s, now);
  if (p && p.all && !s.held && s.endsAt - now > 3000) return Math.max(now, s.startAt + 5000);
  return s.endsAt;
}

function next(s) {
  switch (s.phase) {
    case 'reveal': return startNight(s);
    case 'night': return closeNight(s);
    case 'witch': return closeWitch(s);
    case 'news': return settle(s, s.after);
    case 'hunter': return closeHunter(s);
    case 'day': return startVote(s, null);
    case 'vote': return closeVote(s);
    case 'defense': return phase(s, 'verdict', s.set.tVerdict);
    case 'verdict': return closeVerdict(s);
  }
}

/** Sau mỗi thông báo: xử lý Thợ Săn, kiểm tra thắng thua, rồi đi tiếp. */
function settle(s, after) {
  s.after = after;
  if (s.jesterWin) return finish(s, 'jester');
  if (s.hunt.length) return phase(s, 'hunter', s.set.tHunter);
  const w = winner(s);
  if (w) return finish(s, w);
  if (after === 'day') startDay(s); else startNight(s);
}

function startNight(s) {
  s.night++;
  s.nt = { kills: s.cubRage ? 2 : 1 };
  s.cubRage = 0; s.accused = ''; s.revote = null; s.voteNote = null;
  s.chat = s.chat.filter((c) => c.c === 'dead');
  phase(s, 'night', s.set.tNight);
}

function startDay(s) {
  let t = s.set.tDay;
  if (s.set.shrink) t = Math.max(Math.min(45, t), Math.round(t * alive(s).length / s.size / 5) * 5);
  phase(s, 'day', t);
}

function closeNight(s) {
  const nt = s.nt, tally = {};
  alive(s).forEach((p) => {
    const v = s.acts[p.id];
    if (isWolf(p) && !calm(s)) {
      list(v).forEach((id) => { tally[id] = (tally[id] || 0) + 1; });
    } else if (kind(s, p) === 'guard') {
      nt.guard = v && v[0] !== 'skip' ? v[0] : '';
      p.lastGuard = nt.guard;
      if (nt.guard) log(s, 'Bảo Vệ ' + p.name + ' che chở ' + byId(s, nt.guard).name + '.', 1);
    } else if (v && kind(s, p) === 'suspect') {
      const t = byId(s, v[0]);
      if (t && isWolf(t)) p.hits++;
    }
  });
  nt.victims = shuffle(Object.keys(tally).filter((id) => byId(s, id)?.alive)).sort((x, y) => tally[y] - tally[x]).slice(0, nt.kills);
  if (calm(s)) log(s, 'Đêm đầu bình yên, Sói chỉ nhận mặt nhau.', 1);
  else if (nt.victims.length) log(s, 'Sói cắn ' + nt.victims.map((id) => byId(s, id).name).join(' và ') + '.', 1);
  else log(s, 'Sói không cắn ai.', 1);

  // Ván có lá Phù Thủy thì đêm nào cũng có nhịp này với cùng một đồng hồ, kể cả khi Phù Thủy đã chết
  if (seats(s).some((p) => p.orig === 'witch') && !calm(s)) {
    const t = s.set.tWitch * 1000;
    s.fakeAt = Date.now() + 6000 + rnd(Math.max(1000, Math.min(12000, t - 10000)));
    phase(s, 'witch', s.set.tWitch);
  } else resolveNight(s);
}

function closeWitch(s) {
  alive(s).forEach((p) => {
    const v = s.acts[p.id];
    if (p.role !== 'witch' || !v) return;
    if (v.heal && byId(s, v.heal).alive) { s.nt.heal = v.heal; p.heal = 0; log(s, 'Phù Thủy ' + p.name + ' cứu ' + byId(s, v.heal).name + '.', 1); }
    if (v.poison && byId(s, v.poison).alive) { s.nt.poison = v.poison; p.poison = 0; log(s, 'Phù Thủy ' + p.name + ' hạ độc ' + byId(s, v.poison).name + '.', 1); }
  });
  resolveNight(s);
}

function resolveNight(s) {
  const nt = s.nt, before = alive(s);
  (nt.victims || []).forEach((id) => {
    const p = byId(s, id);
    if (!p || !p.alive || nt.guard === id || nt.heal === id) return;
    if (p.role === 'cursed') {
      p.role = 'wolf';
      p.notes.push('Đêm ' + s.night + ': bạn bị cắn và đã hóa Ma Sói. Từ giờ bạn thuộc phe Sói.');
      log(s, 'Bán Sói ' + p.name + ' hóa thành Ma Sói.', 1);
    } else if (p.lives > 1) {
      p.lives--;
      p.notes.push('Đêm ' + s.night + ': bạn bị Sói cắn nhưng sống sót. Lần sau sẽ không còn may mắn.');
      log(s, 'Già Làng ' + p.name + ' sống sót sau vết cắn.', 1);
    } else kill(s, p, 'wolf');
  });
  const q = nt.poison && byId(s, nt.poison);
  if (q && q.alive) kill(s, q, 'poison');
  const dead = shuffle(before.filter((p) => !p.alive)); // xáo để không lộ thứ tự và nguyên nhân
  const lines = dead.map((p) => p.name + ' đã ra đi trong đêm' + tag(s, p) + '.');
  if (!lines.length) lines.push('Đêm qua không ai bị loại.');
  news(s, 'dawn', lines, 'day');
  lines.forEach((l) => log(s, l));
}

function tag(s, p) {
  if (s.set.reveal === 'role') return ' (' + ROLES[p.role].name + ')';
  if (s.set.reveal === 'team') return isWolf(p) ? ' (là Sói)' : ' (không phải Sói)';
  return '';
}

const CAUSES = { wolf: 'bị Sói cắn', poison: 'trúng độc', vote: 'bị làng loại', shot: 'bị Thợ Săn bắn', love: 'đi theo người yêu', left: 'rời trận' };

function kill(s, p, cause) {
  if (!p.alive) return;
  p.alive = false;
  p.cause = CAUSES[cause] + ' (' + (cause === 'wolf' || cause === 'poison' ? 'đêm ' : 'vòng ') + s.night + ')';
  // Ban ngày đã có thông báo công khai, chỉ ghi mật nguyên nhân ban đêm
  if (cause === 'left') log(s, p.name + ' rời trận' + tag(s, p) + '.');
  else if (s.phase === 'night' || s.phase === 'witch') log(s, p.name + ' ' + CAUSES[cause] + '.', 1);
  if (p.role === 'cub') s.cubRage = 1;
  if (p.role === 'hunter' && s.huntSkip !== p.id) s.hunt.push(p.id);
  if (s.lovers.includes(p.id)) {
    const other = byId(s, s.lovers.find((id) => id !== p.id));
    if (other && other.alive) kill(s, other, 'love');
  }
}

/** Loại người ban ngày, trả về các dòng thông báo (kèm người yêu đi theo). */
function dayKill(s, p, cause, line) {
  const before = alive(s);
  kill(s, p, cause);
  const lines = [line + tag(s, p) + '.'];
  before.forEach((x) => { if (!x.alive && x !== p) lines.push(x.name + ' ra đi theo người yêu' + tag(s, x) + '.'); });
  return lines;
}

function closeHunter(s) {
  const h = byId(s, s.hunt.shift()), v = s.acts[h.id], t = v && v[0] !== 'skip' ? byId(s, v[0]) : null;
  const lines = t && t.alive ? dayKill(s, t, 'shot', 'Thợ Săn ' + h.name + ' bắn ' + t.name) : ['Thợ Săn ' + h.name + ' hạ súng, không bắn ai.'];
  news(s, 'shot', lines, s.after);
  lines.forEach((l) => log(s, l));
}

/* ----- Bỏ phiếu ----- */

function startVote(s, among) {
  s.revote = among;
  if (!among) s.voteNote = null;
  phase(s, 'vote', s.set.tVote);
}
const voteTargets = (s) => alive(s).filter((p) => !p.shown && (!s.revote || s.revote.includes(p.id)));

function closeVote(s) {
  const by = {};
  alive(s).forEach((p) => {
    const v = s.acts[p.id];
    if (!v || p.noVote || (v[0] !== 'skip' && !byId(s, v[0])?.alive)) return;
    (by[v[0]] = by[v[0]] || []).push(p.name);
  });
  const ids = Object.keys(by).sort((a, b) => by[b].length - by[a].length);
  const best = ids.filter((id) => by[id].length === by[ids[0]].length);
  const lines = ids.map((id) => (id === 'skip' ? 'Bỏ qua' : byId(s, id).name) + ': ' + by[id].length + ' phiếu' + (s.set.openVote ? ' (' + by[id].join(', ') + ')' : ''));
  if (lines.length) log(s, 'Phiếu ngày ' + s.night + ' - ' + lines.join('; ') + '.');
  if (!best.length || best.includes('skip')) return news(s, 'lynch', ['Làng không loại ai hôm nay.', ...lines], 'night');
  if (best.length > 1) {
    if (s.set.tie === 'revote' && !s.revote) {
      log(s, 'Hòa phiếu, bỏ phiếu lại.');
      s.voteNote = lines;
      return startVote(s, best);
    }
    return news(s, 'lynch', ['Hòa phiếu, không ai bị loại.', ...lines], 'night');
  }
  s.accused = best[0]; s.voteNote = lines;
  if (s.set.trial) phase(s, 'defense', s.set.tDefense); else lynch(s, lines);
}

function closeVerdict(s) {
  const by = { die: [], live: [] };
  alive(s).forEach((p) => { const v = s.acts[p.id]; if (v && p.id !== s.accused && !p.noVote) by[v[0]].push(p.name); });
  const line = (t, a) => t + ': ' + a.length + ' phiếu' + (s.set.openVote && a.length ? ' (' + a.join(', ') + ')' : '');
  const lines = [line('Loại', by.die), line('Tha', by.live)], p = byId(s, s.accused);
  log(s, 'Phán quyết ' + p.name + ' - ' + lines.join('; ') + '.');
  if (by.die.length > by.live.length) return lynch(s, lines);
  const t = p.name + ' được làng tha.';
  log(s, t);
  news(s, 'lynch', [t, ...lines], 'night');
}

function lynch(s, extra) {
  const p = byId(s, s.accused);
  let lines;
  if (p.role === 'fool') {
    p.shown = 1; p.noVote = 1;
    lines = [p.name + ' lật bài: Chàng Ngốc! Làng tha, nhưng từ giờ không được bỏ phiếu.'];
  } else {
    if (p.role === 'jester') s.jesterWin = 1;
    lines = dayKill(s, p, 'vote', 'Làng đã loại ' + p.name);
  }
  lines.forEach((l) => log(s, l));
  news(s, 'lynch', [...lines, ...extra], 'night');
}

/* ----- Thắng thua ----- */

/** Cặp đôi khác phe: một Sói và một người không thuộc phe Sói. */
function mixedLovers(s) {
  const [a, b] = (s.lovers || []).map((id) => byId(s, id));
  if (!a || !b) return false;
  return (isWolf(a) && ROLES[b.role].side !== 'wolf') || (isWolf(b) && ROLES[a.role].side !== 'wolf');
}

function winner(s) {
  const a = alive(s), w = a.filter(isWolf).length;
  if (!a.length) return 'none';
  if (a.length === 2 && mixedLovers(s) && a.every((p) => s.lovers.includes(p.id))) return 'lovers';
  if (!w) return 'village';
  return w * 2 >= a.length ? 'wolf' : '';
}

function finish(s, w) {
  const mixed = mixedLovers(s);
  s.winner = w;
  seats(s).forEach((p) => {
    const lover = s.lovers.includes(p.id);
    p.win = (w === 'lovers' ? lover : ROLES[p.role].side === w && !(mixed && lover)) && !p.left ? 1 : 0;
    p.games++; p.wins += p.win;
  });
  phase(s, 'end', 0);
  s.endsAt = 0;
}

/* ===================== HÀNH ĐỘNG ===================== */

/** Ban đêm ai cũng có việc để làm nên nhìn điện thoại không đoán được vai. */
function kind(s, p) {
  if (isWolf(p)) return calm(s) ? 'suspect' : 'wolf';
  if (p.role === 'seer') return 'seer';
  if (p.role === 'guard' && !calm(s)) return 'guard';
  if (p.role === 'cupid' && s.night === 1) return 'cupid';
  return 'suspect';
}
function nightTargets(s, p) {
  const k = kind(s, p);
  return alive(s).filter((x) => {
    if (k === 'cupid') return true;
    if (k === 'wolf') return !isWolf(x);
    if (k === 'guard') return (s.set.guardSelf || x !== p) && (s.set.guardRepeat || x.id !== p.lastGuard);
    return x !== p;
  });
}
function nightNeed(s, p) {
  const k = kind(s, p);
  return k === 'cupid' ? 2 : k === 'wolf' ? Math.min(s.nt.kills, nightTargets(s, p).length) : 1;
}

function act(s, me, d) {
  const ids = list(d.pick).map(String);
  if (me.mod) fail('Quản trò không tham gia chơi.');
  const check = (targets, need) => {
    if (ids.length !== need) fail('Bạn cần chọn đúng ' + need + ' người.');
    if (new Set(ids).size !== need || !ids.every((id) => targets.some((p) => p.id === id))) fail('Lựa chọn không hợp lệ.');
  };
  if (s.phase === 'reveal') { s.acts[me.id] = 1; return; }
  if (s.phase === 'hunter') {
    if (s.hunt[0] !== me.id) fail('Chưa đến lượt bạn.');
    if (ids[0] !== 'skip') check(alive(s), 1);
    s.acts[me.id] = [ids[0]];
    return;
  }
  if (!me.alive) fail('Bạn đã bị loại nên không thao tác được.');

  switch (s.phase) {
    case 'night': {
      const k = kind(s, me);
      if (s.acts[me.id] && (k === 'seer' || k === 'cupid')) fail('Bạn đã chọn xong đêm nay.');
      if (k === 'guard' && ids[0] === 'skip') { s.acts[me.id] = ['skip']; return; }
      check(nightTargets(s, me), nightNeed(s, me));
      s.acts[me.id] = ids;
      if (k === 'seer') {
        const t = byId(s, ids[0]), yes = isWolf(t);
        me.notes.push('Đêm ' + s.night + ': ' + t.name + (yes ? ' LÀ Sói.' : ' không phải Sói.'));
        log(s, 'Tiên Tri ' + me.name + ' soi ' + t.name + (yes ? ': là Sói.' : ': không phải Sói.'), 1);
      }
      if (k === 'cupid') pair(s, me, ids);
      if (k === 'wolf') alive(s).forEach((p) => { if (p.bot && isWolf(p)) s.acts[p.id] = ids.slice(); });
      return;
    }
    case 'witch': {
      if (me.role !== 'witch') fail('Chưa đến lượt bạn.');
      if (s.acts[me.id]) fail('Bạn đã chọn xong đêm nay.');
      const o = {};
      if (d.heal) {
        if (!me.heal || !s.nt.victims.includes(d.heal)) fail('Không dùng được bình cứu.');
        o.heal = d.heal;
      }
      if (d.poison) {
        const x = byId(s, d.poison);
        if (!me.poison || !x || !x.alive || x.mod || x === me) fail('Không dùng được bình độc.');
        if (o.heal === d.poison) fail('Không thể vừa cứu vừa hạ độc cùng một người.');
        o.poison = d.poison;
      }
      s.acts[me.id] = o;
      return;
    }
    case 'day':
      if (s.acts[me.id]) delete s.acts[me.id]; else s.acts[me.id] = 1;
      return;
    case 'vote':
      if (me.noVote) fail('Bạn đã mất quyền bỏ phiếu.');
      if (ids[0] !== 'skip') check(voteTargets(s).filter((p) => p !== me), 1);
      s.acts[me.id] = [ids[0]];
      return;
    case 'defense':
      if (s.accused !== me.id) fail('Chưa đến lượt bạn.');
      s.acts[me.id] = 1;
      return;
    case 'verdict':
      if (me.noVote || s.accused === me.id) fail('Bạn không bỏ phiếu ở lượt này.');
      if (ids[0] !== 'live' && ids[0] !== 'die') fail('Lựa chọn không hợp lệ.');
      s.acts[me.id] = [ids[0]];
      return;
  }
  fail('Lúc này chưa có gì để chọn.');
}

function pair(s, cupid, ids) {
  s.lovers = ids.slice();
  const [a, b] = ids.map((id) => byId(s, id));
  a.notes.push('Bạn và ' + b.name + ' là một cặp đôi. Một người bị loại, người kia đi theo.');
  b.notes.push('Bạn và ' + a.name + ' là một cặp đôi. Một người bị loại, người kia đi theo.');
  cupid.notes.push('Bạn đã ghép đôi ' + a.name + ' và ' + b.name + '.');
  log(s, 'Thần Tình Yêu ' + cupid.name + ' ghép đôi ' + a.name + ' và ' + b.name + '.', 1);
}

/** Người máy chọn ngẫu nhiên, đủ để lấp ghế và chơi thử. */
function botsAct(s, among = s.players) {
  if (!inGame(s)) return;
  let pack = null;
  among.filter((p) => p.bot).forEach((p) => {
    if (s.phase === 'hunter' ? s.hunt[0] !== p.id : s.phase !== 'reveal' && !p.alive) return;
    const d = {};
    let t;
    switch (s.phase) {
      case 'reveal': break;
      case 'night': {
        const wolf = kind(s, p) === 'wolf';
        d.pick = wolf && pack ? pack : shuffle(nightTargets(s, p)).slice(0, nightNeed(s, p)).map((x) => x.id);
        if (!d.pick.length) return;
        if (wolf) pack = d.pick;
        break;
      }
      case 'witch':
        if (p.role !== 'witch') return;
        if (p.heal && s.nt.victims.length && Math.random() < 0.6) d.heal = s.nt.victims[0];
        if (p.poison && s.night > 1 && Math.random() < 0.3) {
          t = pickOne(alive(s).filter((x) => x !== p && x.id !== d.heal));
          if (t) d.poison = t.id;
        }
        break;
      case 'hunter':
        t = pickOne(alive(s));
        d.pick = [t ? t.id : 'skip'];
        break;
      case 'vote':
        if (p.noVote) return;
        t = pickOne(voteTargets(s).filter((x) => x !== p && !(isWolf(p) && isWolf(x))));
        d.pick = [t && Math.random() < 0.9 ? t.id : 'skip'];
        break;
      case 'verdict':
        if (p.noVote || p.id === s.accused) return;
        d.pick = [Math.random() < 0.65 ? 'die' : 'live'];
        break;
      case 'defense':
        if (p.id !== s.accused) return;
        break;
      default: return;
    }
    act(s, p, d);
  });
}

function chatChannel(s, me) {
  if (!inGame(s) || me.mod) return '';
  if (!me.alive) return 'dead';
  return isWolf(me) && s.phase === 'night' ? 'wolf' : '';
}

/* ===================== LỆNH =====================
 * host : chỉ chủ phòng
 * phase: chỉ áp dụng nếu nhịp chơi chưa đổi kể từ lúc người chơi bấm
 */

const lobbyOnly = (s) => { if (s.phase !== 'lobby') fail('Chỉ chỉnh được khi đang ở phòng chờ.'); };
const roomFull = (s) => { if (seats(s).length >= MAX_PLAYERS) fail('Phòng đã đủ ' + MAX_PLAYERS + ' người chơi.'); };
const BOT_NAMES = ['Tèo', 'Tí', 'Bưởi', 'Mít', 'Sửu', 'Cam', 'Dậu', 'Ổi', 'Mão', 'Khoai', 'Ngọ', 'Na', 'Hợi', 'Me', 'Thìn', 'Quýt'];

const COMMANDS = {
  tick: { idle: true, run() {} },

  act: { phase: true, run(s, me, d) { act(s, me, d); } },

  chat: { run(s, me, d) {
    const c = chatChannel(s, me), t = cleanText(d.text, 140);
    if (!c) fail('Bạn không chat được lúc này.');
    if (!t) return;
    s.chat.push({ c, n: me.name, t });
    if (s.chat.length > 60) s.chat.shift();
  } },

  leave: { run(s, me) {
    if (me.host) {
      const n = s.players.find((p) => !p.bot && p !== me && !p.left);
      if (n) { me.host = 0; n.host = 1; s.set.auto = true; }
    }
    removePlayer(s, me);
    return { left: 1 };
  } },

  claim: { run(s, me, d, ctx) {
    if (ctx.hostHere) fail('Chủ phòng vẫn đang kết nối.');
    giveHost(s, me);
  } },

  transfer: { host: true, run(s, me, d) {
    const p = byId(s, d.id);
    if (!p || p.bot || p.left) fail('Không chuyển được cho người này.');
    giveHost(s, p);
  } },

  kick: { host: true, run(s, me, d) {
    const p = byId(s, d.id);
    if (!p || p === me) fail('Không loại được người này.');
    if (p.ch) goodbye(s, p.ch, 'Chủ phòng đã mời bạn ra khỏi phòng.');
    removePlayer(s, p);
  } },

  mode: { host: true, run(s, me, d) {
    lobbyOnly(s);
    if (!d.mod && me.mod) roomFull(s);
    me.mod = d.mod ? 1 : 0;
    fixDeck(s);
  } },

  bots: { host: true, run(s, me, d) {
    lobbyOnly(s);
    if (d.add) {
      roomFull(s);
      const used = s.players.map((p) => p.name);
      s.players.push(newPlayer(s, BOT_NAMES.map((n) => 'Bot ' + n).find((n) => !used.includes(n)), '', true));
    } else {
      const i = s.players.findLastIndex((p) => p.bot);
      if (i >= 0) s.players.splice(i, 1);
    }
    fixDeck(s);
  } },

  set: { host: true, run(s, me, d) {
    const k = d.key, v = d.val, set = s.set;
    if (k === 'auto') {
      set.auto = !!v;
      if (set.auto && s.endsAt && !s.paused && s.endsAt < Date.now()) s.endsAt = Date.now() + 5000;
      return;
    }
    lobbyOnly(s);
    if (k === 'level' && Object.hasOwn(LEVELS, v)) { Object.assign(set, LEVELS[v], { level: v }); s.custom = false; fixDeck(s); }
    else if (k === 'pace' && Object.hasOwn(PACES, v)) Object.assign(set, PACES[v], { pace: v });
    else if (Object.hasOwn(LIMITS, k)) { const [lo, hi] = LIMITS[k]; set[k] = Math.max(lo, Math.min(hi, Math.round(Number(v)) || lo)); set.pace = ''; }
    else if (['calm', 'trial', 'openVote', 'guardRepeat', 'guardSelf', 'deadSee', 'shrink'].includes(k)) set[k] = !!v;
    else if (k === 'reveal' && ['role', 'team', 'none'].includes(v)) set.reveal = v;
    else if (k === 'tie' && ['none', 'revote'].includes(v)) set.tie = v;
    else fail('Cài đặt không hợp lệ.');
  } },

  deck: { host: true, run(s, me, d) {
    lobbyOnly(s);
    if (d.reset) { s.custom = false; fixDeck(s); return; }
    if (!Object.hasOwn(ROLES, d.role) || d.role === 'villager') fail('Vai không hợp lệ.');
    s.custom = true;
    s.deck[d.role] = Math.max(0, Math.min(ROLES[d.role].max, (s.deck[d.role] || 0) + (d.add ? 1 : -1)));
    fixDeck(s);
  } },

  start: { host: true, run(s) { if (s.phase === 'lobby') startGame(s); } },

  pause: { host: true, phase: true, run(s) {
    if (!inGame(s)) return;
    const now = Date.now();
    if (s.paused) { s.endsAt = now + s.paused; s.paused = 0; } else s.paused = Math.max(1000, s.endsAt - now);
  } },

  more: { host: true, phase: true, run(s) {
    if (!inGame(s)) return;
    if (s.paused) s.paused += 30000; else s.endsAt = Math.max(s.endsAt, Date.now()) + 30000;
    s.held = 1; // chủ phòng vừa cộng giờ thì không tự rút ngắn nữa
  } },

  next: { host: true, phase: true, run(s) { if (inGame(s)) next(s); } },
  stop: { host: true, run(s) { if (s.phase !== 'lobby') toLobby(s); } },
  again: { host: true, run(s) { if (s.phase === 'end') toLobby(s); } }
};

/* ===================== GÓC NHÌN TỪNG NGƯỜI ===================== */

function view(s, me) {
  const now = Date.now(), live = s.phase !== 'lobby', over = s.phase === 'end';
  const all = over || (live && !!(me.mod || (!me.alive && s.set.deadSee)));
  const lovers = s.lovers || [];
  const v = {
    rev: s.rev, code: s.code, phase: s.phase, pid: s.pid, night: s.night, startAt: s.startAt, endsAt: s.endsAt,
    paused: s.paused, wake: wakeAt(s, now), set: s.set, deck: s.deck, custom: s.custom, balance: balance(s.deck), gameNo: s.gameNo,
    calm: live && calm(s), all, accused: live ? s.accused : '',
    voteNote: (s.phase === 'vote' && s.revote) || s.phase === 'defense' || s.phase === 'verdict' ? s.voteNote : null,
    news: ['news', 'day', 'hunter'].includes(s.phase) ? s.news : null, winner: over ? s.winner : ''
  };
  if (!live) v.problem = deckProblem(s);
  const g = live ? progress(s, now) : null;
  if (g && (me.mod || s.phase !== 'witch')) v.prog = me.mod ? g : { done: g.done, of: g.of };

  v.me = { id: me.id, name: me.name, host: me.host || 0, mod: me.mod || 0, alive: me.alive, role: live && !me.mod ? me.role : '', noVote: me.noVote || 0, notes: me.notes || [] };
  v.players = s.players.map((q) => {
    const o = { id: q.id, name: q.name, alive: q.alive, bot: q.bot, mod: q.mod || 0, host: q.host || 0, left: q.left || 0, wins: q.wins, games: q.games };
    if (!live || q.mod) return o;
    if (all || q === me || q.shown) o.role = q.role;
    else if (isWolf(q) && (isWolf(me) || me.role === 'minion')) o.role = isWolf(me) ? q.role : 'wolf';
    else if (!q.alive && s.set.reveal === 'role') o.role = q.role;
    else if (!q.alive && s.set.reveal === 'team') o.side = isWolf(q) ? 'wolf' : 'other';
    if (q.shown) o.shown = 1;
    if (lovers.includes(q.id) && (all || lovers.includes(me.id) || me.role === 'cupid')) o.lover = 1;
    if (over) Object.assign(o, { win: q.win, orig: q.orig, cause: q.cause, hits: q.hits });
    if (me.mod || ['vote', 'verdict', 'reveal'].includes(s.phase)) o.done = s.acts[q.id] !== undefined ? 1 : 0;
    if (me.mod && s.acts[q.id] !== undefined) o.act = s.acts[q.id];
    return o;
  });
  if (live) {
    v.prompt = me.mod ? null : prompt(s, me);
    v.log = s.log.filter((l) => !l.s || all);
    if (me.mod && s.phase === 'witch') v.victims = s.nt.victims;
    v.ch = chatChannel(s, me);
    v.chat = s.chat.filter((c) => c.c === v.ch || me.mod);
  }
  return v;
}

function prompt(s, me) {
  const ids = (a) => a.map((p) => p.id), cur = s.acts[me.id];
  if (s.phase === 'reveal') return { kind: 'reveal', done: !!cur };
  if (s.phase === 'hunter') return s.hunt[0] === me.id ? { kind: 'hunter', need: 1, skip: 1, targets: ids(alive(s)), cur } : null;
  if (!me.alive) return null;
  switch (s.phase) {
    case 'night': {
      const k = kind(s, me), o = { kind: k, need: nightNeed(s, me), targets: ids(nightTargets(s, me)), cur };
      if (k === 'guard') o.skip = 1;
      if (cur && (k === 'seer' || k === 'cupid')) o.locked = 1;
      if (k === 'seer' && cur) o.result = isWolf(byId(s, cur[0])) ? 1 : 0;
      if (k === 'wolf') {
        o.pack = {};
        alive(s).forEach((p) => { if (isWolf(p) && p !== me && s.acts[p.id]) o.pack[p.id] = s.acts[p.id]; });
      }
      return o;
    }
    case 'witch':
      if (me.role !== 'witch') return null;
      return { kind: 'witch', victims: me.heal ? s.nt.victims.filter((id) => byId(s, id).alive) : [], heal: me.heal, poison: me.poison, cur, targets: ids(alive(s).filter((p) => p !== me)) };
    case 'day': return { kind: 'day', done: !!cur };
    case 'vote': return me.noVote ? null : { kind: 'vote', need: 1, skip: 1, cur, targets: ids(voteTargets(s).filter((p) => p !== me)) };
    case 'defense': return s.accused === me.id ? { kind: 'defense', done: !!cur } : null;
    case 'verdict': return s.accused === me.id || me.noVote ? null : { kind: 'verdict', cur };
  }
  return null;
}

/* ===================== KẾT NỐI SUPABASE ===================== */
/*=== HẾT PHẦN LUẬT CHƠI ===*/

const BASE = Deno.env.get('SUPABASE_URL');
/* Supabase tự cấp khóa cho hàm, bạn không phải điền gì. Project mới dùng SUPABASE_SECRET_KEYS, project cũ dùng khóa service_role. */
const KEY = (() => {
  try {
    const all = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    const k = all.default || Object.values(all)[0];
    if (k) return k;
  } catch { /* dùng khóa cũ bên dưới */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
})();
const HEADERS = { 'Content-Type': 'application/json', apikey: KEY, ...(KEY.startsWith('eyJ') ? { Authorization: 'Bearer ' + KEY } : {}) };

async function db(fn, args) {
  const r = await fetch(BASE + '/rest/v1/rpc/' + fn, { method: 'POST', headers: HEADERS, body: JSON.stringify(args) });
  if (r.ok) return await r.json();
  const text = await r.text();
  console.error(fn, r.status, text);
  if (/PGRST202|42883|42P01|42501/.test(text)) fail('Máy chủ chưa có bảng dữ liệu. Chủ game cần chạy file supabase/schema.sql trong SQL Editor.');
  throw new Error(fn + ' ' + r.status);
}

/** Gửi nhiều tin một lần. Mỗi tin tới kênh riêng của một người. */
async function broadcast(messages) {
  if (!messages.length) return true;
  const r = await fetch(BASE + '/realtime/v1/api/broadcast', { method: 'POST', headers: HEADERS, body: JSON.stringify({ messages }) });
  if (!r.ok) console.error('broadcast', r.status, await r.text());
  return r.ok;
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Làm nốt sau khi đã trả lời người bấm, để họ không phải chờ. */
function later(promise) {
  promise = promise.catch((e) => console.error(e));
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(promise);
}

/**
 * Đẩy trạng thái mới cho cả phòng, trừ người vừa bấm (họ nhận qua câu trả lời).
 * 16 người bấm gần như cùng lúc thì gộp lại: chỉ lần ghi cuối cùng mới đẩy. Đổi nhịp chơi thì đẩy ngay.
 */
async function pushRoom(s, except, urgent) {
  if (!urgent) {
    await sleep(150);
    const row = await db('ms_load', { p_code: s.code });
    if (!row || row.rev !== s.rev) return; // đã có lần ghi sau, để lần đó đẩy
  }
  await broadcast(s.players.filter((p) => p.ch && p.id !== except).map((p) => ({
    topic: 'ms-' + p.ch, event: 'view', private: false, payload: { now: Date.now(), view: view(s, p) }
  })));
}

/**
 * Đọc phòng, chạy work(s), ghi lại. Có người ghi chen ngang thì chạy lại work trên bản mới nhất.
 * work trả về { s, save, quiet, except, reply }.
 */
async function change(code, work) {
  let row = await db('ms_load', { p_code: code });
  for (let i = 0; i < 40; i++) {
    if (!row) fail('Không tìm thấy phòng ' + code + '. Phòng có thể đã hết hạn.', true);
    const pid = row.state.pid, out = work(Object.assign(row.state, { rev: row.rev })), s = out.s;
    if (!out.save) return out.reply(s);
    const { rev, bye, ...state } = s;
    const r = await db('ms_save', { p_code: code, p_rev: rev, p_state: state });
    if (r && r.ok) {
      s.rev = rev + 1;
      if (bye) later(broadcast(bye.map((b) => ({ topic: 'ms-' + b.ch, event: 'gone', private: false, payload: { err: b.msg } }))));
      if (!out.quiet) later(pushRoom(s, out.except, s.pid !== pid));
      return out.reply(s);
    }
    row = r;
    await sleep(Math.random() * Math.min(120, 15 * (i + 1)));
  }
  fail('Nhiều người thao tác cùng lúc, bạn thử lại nhé.');
}

/* ===================== CÁC LỜI GỌI TỪ TRÌNH DUYỆT ===================== */

const entry = (s, p) => ({ now: Date.now(), room: s.code, token: p.token, ch: p.ch, view: view(s, p) });

async function create(q) {
  const name = cleanName(q.name), pin = cleanPin(q.pin), abc = 'ABCDEGHKLMNPQRSTVXY';
  for (let i = 0; i < 20; i++) {
    const code = Array.from({ length: 4 }, () => abc[rnd(abc.length)]).join('');
    const s = newRoom(code, name, pin, q.mod);
    if (await db('ms_create', { p_code: code, p_state: s })) { s.rev = 1; return entry(s, s.players[0]); }
  }
  fail('Chưa tạo được phòng, bạn thử lại nhé.');
}

async function join(q) {
  const name = cleanName(q.name), pin = cleanPin(q.pin);
  return await change(cleanCode(q.room), (s) => {
    const { p, err } = joinRoom(s, name, pin);
    return { s, save: true, quiet: !!err, except: p?.id, reply: (s) => err ? { err } : entry(s, p) };
  });
}

/** Điểm danh, đồng thời lấy trạng thái mới nếu máy này bị lỡ tin. */
async function sync(q) {
  const row = await db('ms_beat', { p_code: cleanCode(q.room), p_token: String(q.token || '') });
  if (!row) fail('Không tìm thấy phòng. Phòng có thể đã hết hạn.', true);
  const s = Object.assign(row.state, { rev: row.rev }), me = auth(s, q.token), out = {};
  if (me.host) out.on = row.seen;
  else out.hostGone = !row.seen.includes(s.players.find((p) => p.host)?.id);
  if (needTick(s, Date.now())) return { ...await command({ ...q, op: 'tick' }), ...out };
  out.now = Date.now();
  if (q.rev === s.rev) out.same = 1; else out.view = view(s, me);
  return out;
}

async function command(q) {
  const cmd = Object.hasOwn(COMMANDS, q.op) ? COMMANDS[q.op] : fail('Lệnh không hợp lệ.');
  const code = cleanCode(q.room), d = q.data && typeof q.data === 'object' ? q.data : {}, ctx = {};
  if (q.op === 'claim') {
    const row = await db('ms_beat', { p_code: code, p_token: String(q.token || '') });
    ctx.hostHere = !!row && row.seen.includes(row.state.players.find((p) => p.host)?.id);
  }
  return await change(code, (s) => {
    const id = auth(s, q.token).id;
    let save = tick(s), extra = {}, left = false;
    if (cmd.host && !byId(s, id).host) extra.err = 'Chỉ chủ phòng làm được việc này.';
    else if (cmd.phase && d.pid !== s.pid) extra.late = 1; // bấm trễ, nhịp chơi đã đổi: không áp nhầm
    else if (!cmd.idle) {
      const before = structuredClone(s);
      try {
        left = !!cmd.run(s, byId(s, id), d, ctx)?.left;
        tick(s);
        save = true;
      } catch (e) {
        if (!e.user) throw e;
        s = before; extra.err = e.message;
      }
    }
    return {
      s, save, except: id,
      reply(s) {
        if (left) return { left: 1 };
        if (cmd.idle && q.rev === s.rev) return { now: Date.now(), same: 1 };
        return { now: Date.now(), ...extra, view: view(s, byId(s, id)) };
      }
    };
  });
}

/** Mở địa chỉ của hàm bằng trình duyệt để kiểm tra đã cài đủ chưa. */
async function health() {
  const out = { ma_soi: 'ok', khoa: KEY ? 'ok' : 'THIẾU', du_lieu: 'ok', realtime: 'ok' };
  try { await db('ms_load', { p_code: 'AAAA' }); } catch (e) { out.du_lieu = 'LỖI: ' + e.message; }
  try { if (!await broadcast([{ topic: 'ms-test', event: 'test', private: false, payload: {} }])) out.realtime = 'LỖI, xem Logs của hàm'; } catch (e) { out.realtime = 'LỖI: ' + e.message; }
  return out;
}

const CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-region', 'Access-Control-Max-Age': '86400'
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'GET') return json(await health());
  try {
    const body = await req.text();
    if (body.length > 4000) fail('Yêu cầu không hợp lệ.');
    const q = JSON.parse(body);
    if (q.op === 'create') return json(await create(q));
    if (q.op === 'join') return json(await join(q));
    if (q.op === 'sync') return json(await sync(q));
    return json(await command(q));
  } catch (e) {
    if (e?.user) return json({ err: e.message, gone: e.gone || undefined });
    console.error(e);
    return json({ err: 'Máy chủ đang bận, bạn thử lại nhé.' }, 500);
  }
});
