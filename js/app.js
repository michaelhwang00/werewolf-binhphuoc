/* MA SÓI BÌNH PHƯỚC - giao diện
 * Trang chỉ vẽ những gì máy chủ gửi về (biến V) và gửi lại thao tác của người chơi.
 */
import { ROLES as R, ORDER, MAX_PLAYERS, MIN_PLAYERS } from './roles.js';
import { ICO, ico, ROOF } from './icons.js';
import { call, listen, hangUp, revive, isLive, serverNow, configProblem } from './net.js';
import { qrcode } from './vendor/qrcode.js';

const $ = (id) => document.getElementById(id);
const app = $('app'), dlg = $('dlg'), sheet = $('sheet');
const askedRoom = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

/* ---------- Trạng thái máy này ---------- */
let sess = null;           // { room, token, ch }
let V = null;              // góc nhìn máy chủ gửi về
let sel = [], witch = {};  // lựa chọn đang bấm dở
let peek = false;          // đang mở vai
let on = null, hostGone = false, lastPid = -1;
let voice = false, sound = true, audio = null, sheetFn = null;
const openD = {};
const form = { tab: askedRoom ? 'join' : '', room: askedRoom, name: '', pin: '', mod: false, err: '', busy: false };

const mem = {};
function store(k, v) {
  try {
    if (v === undefined) return localStorage.getItem(k);
    if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
  } catch { if (v === undefined) return mem[k] || null; mem[k] = v; }
  return null;
}
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const P = (id) => V.players.find((p) => p.id === id) || { name: '?' };
const seats = () => V.players.filter((p) => !p.mod);
const inGame = () => V.phase !== 'lobby' && V.phase !== 'end';
const initial = (n) => esc([...n.replace('Bot ', '')][0].toUpperCase());
const same = (a, b) => [].concat(a || []).sort().join() === [].concat(b || []).sort().join();
const mmss = (s) => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

let toastT;
function toast(t) {
  const e = $('toast');
  e.textContent = t; e.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), 3200);
}

/* ---------- Vào phòng, ra phòng ---------- */
function connect(d) {
  sess = { room: d.room, token: d.token, ch: d.ch };
  store('masoi', JSON.stringify(sess));
  V = null; lastPid = -1; lastHtml = '';
  take(d);
  start();
}
function start() {
  listen(sess.ch, {
    view: (d) => { if (sess) take(d); },
    gone: (d) => quit(d.err),
    state: () => sync() // vừa nối được hoặc vừa đứt: lấy ngay trạng thái mới, phòng khi lỡ tin
  });
  scheduleSync(1500);
}
async function enter(op) {
  readForm(); form.err = '';
  if (!form.name.trim()) form.err = 'Bạn chưa nhập tên.';
  else if (!/^\d{4}$/.test(form.pin)) form.err = 'Mã PIN gồm đúng 4 chữ số.';
  else if (op === 'join' && !/^[A-Za-z]{4}$/.test(form.room.trim())) form.err = 'Mã phòng gồm 4 chữ cái.';
  if (form.err || form.busy) return home();
  form.busy = true; home(); unlockAudio(); wake();
  try {
    const d = await call({ op, room: form.room.trim().toUpperCase(), name: form.name, pin: form.pin, mod: form.mod });
    form.busy = false;
    if (d.err) { form.err = d.err; return home(); }
    store('masoi_name', form.name.trim());
    connect(d);
  } catch {
    form.busy = false;
    form.err = 'Không kết nối được máy chủ. Bạn kiểm tra mạng rồi thử lại nhé. Nếu cả nhóm đều bị, có thể project Supabase đang tạm dừng.';
    home();
  }
}
function quit(msg) {
  sess = null; V = null; lastHtml = '';
  clearTimeout(syncT); clearTimeout(tickT);
  hangUp(); store('masoi', null); closeSheet();
  $('net').classList.add('hide');
  form.err = msg || '';
  home();
}

/* ---------- Đồng bộ ----------
 * Bình thường máy chủ tự đẩy trạng thái mới xuống. Máy chỉ điểm danh mỗi 20 giây.
 * Kênh đẩy bị đứt thì tự chuyển sang hỏi mỗi 2,5 giây cho tới khi nối lại được.
 */
let syncT = 0, syncing = false, fails = 0;
function scheduleSync(ms) { clearTimeout(syncT); syncT = setTimeout(sync, ms); }
async function sync() {
  if (!sess || syncing) return;
  syncing = true;
  const who = sess;
  try {
    const d = await call({ op: 'sync', room: sess.room, token: sess.token, rev: V ? V.rev : -1 });
    if (sess !== who) return;
    fails = 0; $('net').classList.add('hide');
    if (d.gone) return quit(d.err);
    if (d.err) toast(d.err); else take(d);
  } catch {
    if (sess !== who) return;
    if (++fails > 1) $('net').classList.remove('hide');
  } finally {
    syncing = false;
    if (sess) {
      revive(8000);
      scheduleSync(fails ? Math.min(15000, 2000 * fails) : isLive() ? 20000 : document.hidden ? 9000 : 2500);
    }
  }
}
function take(d) {
  let redraw = false;
  if (d.on && !same(on, d.on)) { on = d.on; redraw = true; }
  if (d.hostGone !== undefined && d.hostGone !== hostGone) { hostGone = d.hostGone; redraw = true; }
  if (d.view && (!V || d.view.rev >= V.rev)) {
    if (V && V.me.host && d.view.players.length > V.players.length) scheduleSync(2500); // có người mới: hỏi lại ai đang kết nối
    V = d.view; redraw = true;
  }
  if (!V) return;
  if (V.pid !== lastPid) phaseChanged();
  if (redraw) render();
  planTick();
}

/* ---------- Báo hết giờ ----------
 * Máy chủ không có đồng hồ chạy nền. Các máy thay phiên nhau báo khi hết giờ:
 * một máy báo trước, máy kế tiếp chỉ báo nếu sau đó vẫn chưa thấy chuyển nhịp.
 */
let tickT = 0, tickTry = 0;
function planTick() {
  clearTimeout(tickT);
  if (!sess || !V || !V.wake) return;
  const ps = V.players.filter((p) => !p.bot && !p.left), n = Math.max(1, ps.length);
  const turn = (Math.max(0, ps.findIndex((p) => p.id === V.me.id)) + V.pid) % n, now = serverNow();
  let ms;
  if (V.wake < 0) { // đêm khuya: cả nhóm thay nhau báo đều đặn, mỗi 1,2 giây một máy
    const cycle = Math.max(2400, n * 1200);
    ms = V.startAt + 5000 + turn * 1200 - now;
    while (ms < 200) ms += cycle;
  } else ms = Math.max(tickTry ? 300 : 0, V.wake - now) + 60 + turn * 250;
  tickT = setTimeout(sendTick, ms);
}
async function sendTick() {
  if (!sess || !V) return;
  const who = sess;
  tickTry++;
  try {
    const d = await call({ op: 'tick', room: sess.room, token: sess.token, rev: V.rev });
    if (sess !== who) return;
    if (d.gone) return quit(d.err);
    if (d.view) tickTry = 0;
    take(d);
  } catch { if (sess === who) tickT = setTimeout(planTick, 1500); }
}

/* ---------- Gửi thao tác ----------
 * Thao tác được xếp hàng nên bấm nhanh nhiều lần không bị mất.
 * guess(V) đổi trước trên màn hình cho phản hồi tức thì, câu trả lời của máy chủ sẽ sửa lại nếu khác.
 */
let queue = Promise.resolve(), pending = 0;
const flying = {}, REPEAT = ['deck', 'bots', 'set', 'chat'];
function cmd(op, data = {}, { guess, done } = {}) {
  if (!sess || pending >= 12 || (flying[op] && !REPEAT.includes(op))) return;
  const who = sess, body = { op, room: sess.room, token: sess.token, data: { ...data, pid: V.pid } };
  if (guess) { V = structuredClone(V); guess(V); render(); }
  pending++; flying[op] = (flying[op] || 0) + 1;
  document.body.setAttribute('aria-busy', 'true');
  queue = queue.then(async () => {
    let d = null;
    try { if (sess === who) d = await call(body); } catch { /* báo bên dưới */ }
    flying[op]--;
    if (!--pending) document.body.removeAttribute('aria-busy');
    if (sess !== who) return;
    if (!d) { toast('Chưa gửi được, bạn thử lại nhé.'); if (V) V.rev = -1; return sync(); }
    if (d.gone) return quit(d.err);
    if (d.left) return quit('');
    if (d.err) toast(d.err); else if (d.late) toast('Nhịp chơi vừa chuyển, bạn xem lại nhé.');
    if (pending && d.view && V && d.view.pid === V.pid && !d.err) return; // còn thao tác sau, chờ bản cuối để không giật
    take(d);
    if (!d.err && !d.late && done) { done(); render(); }
  });
}

/* ---------- Chuyển nhịp: âm thanh, rung, đọc lời dẫn ---------- */
function phaseChanged() {
  const first = lastPid === -1, cur = V.prompt?.targets && V.prompt.cur;
  lastPid = V.pid; tickTry = 0;
  sel = Array.isArray(cur) ? [...cur] : [];
  witch = {};
  peek = false; // che vai lại mỗi khi chuyển nhịp
  app.dataset.fresh = '1';
  if (first) return;
  scrollTo(0, 0);
  chime(V.phase);
  try { navigator.vibrate?.(V.phase === 'night' ? [80, 60, 80] : 90); } catch { /* máy không rung được */ }
  speak();
}
function unlockAudio() {
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { /* không có âm thanh */ }
}
const NOTES = { night: [220, 165], witch: [294, 349], news: [392, 523], day: [392, 494, 587], vote: [330, 330, 330], hunter: [523, 262], end: [392, 494, 587, 784] };
function chime(ph) {
  if (!sound || !audio) return;
  try {
    (NOTES[ph] || [440]).forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.17;
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + 0.55);
    });
  } catch { /* bỏ qua */ }
}
function speak() {
  if (!voice || !window.speechSynthesis) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(script()), vi = speechSynthesis.getVoices().find((x) => /^vi/i.test(x.lang));
    u.lang = 'vi-VN'; u.rate = 0.95;
    if (vi) u.voice = vi;
    speechSynthesis.speak(u);
  } catch { /* bỏ qua */ }
}
function wake() { try { navigator.wakeLock?.request('screen').catch(() => {}); } catch { /* bỏ qua */ } }

/* ---------- Lời dẫn cho quản trò ---------- */
const names = (ids) => ids.map((i) => P(i).name).join(' và ');
const WIN = {
  village: ['Dân Làng thắng', 'Mọi con Sói đã bị loại.'], wolf: ['Phe Sói thắng', 'Sói đã chiếm ít nhất một nửa làng.'],
  lovers: ['Cặp đôi thắng', 'Họ là hai người cuối cùng còn sống.'], jester: ['Chú Hề thắng', 'Cả làng đã mắc bẫy và tự tay loại Chú Hề.'],
  none: ['Hòa', 'Không còn ai sống sót.']
};
function script() {
  const a = V.accused ? P(V.accused).name : '';
  switch (V.phase) {
    case 'reveal': return 'Chào mừng cả làng. Mỗi người hãy xem vai của mình, nhớ kỹ và đừng để ai nhìn thấy.';
    case 'night': return 'Đêm thứ ' + V.night + ' buông xuống. Cả làng giữ im lặng, nhìn vào điện thoại và chọn phần việc của mình.' + (V.calm ? ' Đêm nay bình yên, Sói chỉ nhận mặt nhau.' : '');
    case 'witch': return 'Đêm đã khuya. Nếu còn Phù Thủy, hãy quyết định dùng thuốc hay không.';
    case 'news': return ({ dawn: 'Trời sáng, cả làng thức dậy. ', lynch: 'Làng đã có kết quả. ', shot: 'Tiếng súng vang lên. ' }[V.news.kind] || '') + V.news.lines.filter((l) => !/ phiếu/.test(l)).join(' ');
    case 'hunter': return 'Thợ Săn đã bị loại và đang giương súng. Thợ Săn, bạn chọn ai?';
    case 'day': return 'Bắt đầu thảo luận ngày thứ ' + V.night + '. Ai có manh mối, xin mời lên tiếng.';
    case 'vote': return V.voteNote ? 'Hòa phiếu. Cả làng bỏ phiếu lại giữa những người dẫn đầu.' : 'Đến giờ bỏ phiếu. Mỗi người chọn một người mà bạn nghi là Sói.';
    case 'defense': return a + ' bị đề cử nhiều nhất. Mời ' + a + ' biện hộ, mọi người giữ im lặng lắng nghe.';
    case 'verdict': return 'Cả làng quyết định: loại hay tha ' + a + '?';
    case 'end': return 'Ván chơi kết thúc. ' + WIN[V.winner][0] + '. ' + WIN[V.winner][1];
  }
  return '';
}
const TIPS = {
  reveal: 'Nhắc mọi người úp màn hình sau khi xem. Chờ đủ người xác nhận rồi mới sang đêm.',
  night: 'Giữ phòng yên lặng. Đừng gọi tên hay nhìn lâu vào ai, vì ánh mắt của bạn cũng là manh mối.',
  witch: 'Nhịp này diễn ra cả khi Phù Thủy đã chết. Cứ dẫn bình thường để không ai đoán được.',
  news: 'Đọc chậm, dừng một nhịp trước khi nói tên người bị loại.',
  hunter: 'Đếm ngược thành tiếng để tăng kịch tính.',
  day: 'Ai im lặng lâu thì mời nói. Ai nói lấn thì cho mỗi người 20 giây. Đang gay cấn thì cộng thêm 30 giây.',
  vote: 'Nhắc mọi người chốt phiếu, không bàn thêm.',
  defense: 'Chỉ người bị đề cử được nói. Cắt lời người khác nếu cần.',
  verdict: 'Cần số phiếu Loại nhiều hơn Tha thì mới bị loại. Bằng nhau là được tha.'
};
const TITLE = { reveal: 'Xem vai', night: 'Đêm', witch: 'Đêm khuya', hunter: 'Phát súng cuối', day: 'Thảo luận', vote: 'Bỏ phiếu', defense: 'Biện hộ', verdict: 'Phán quyết', end: 'Kết thúc' };

/* ---------- Trang chủ ---------- */
function readForm() {
  for (const k of ['room', 'name', 'pin']) { const e = $('f_' + k); if (e) form[k] = e.value; }
}
function home() {
  document.body.className = ''; lastHtml = '';
  const t = form.tab, bad = configProblem(), err = bad || form.err, dis = bad || form.busy ? ' disabled' : '';
  let h = '<header class="hero"><svg class="moon" viewBox="0 0 176 176" aria-hidden="true"><circle cx="88" cy="88" r="80" fill="currentColor"/><g transform="translate(34 40) scale(2.25)" color="#14213D">' + ICO.wolf + '</g></svg><h1>Ma Sói Bình Phước</h1><p>Mỗi người một điện thoại. Hệ thống chia vai và cầm nhịp, cả nhóm chỉ việc nghi ngờ nhau.</p>' + ROOF + '</header><main class="wrap">';
  const error = err ? '<p class="err" role="alert">' + esc(err) + '</p>' : '';
  if (!t) {
    h += error + '<button class="btn pri full" data-a="tab" data-v="join">Vào phòng</button><button class="btn full" data-a="tab" data-v="create">Tạo phòng mới</button><button class="btn full" data-a="rules">Xem luật chơi</button>';
  } else {
    const c = t === 'create';
    h += '<section class="card"><div class="row between"><h2>' + (c ? 'Tạo phòng' : 'Vào phòng') + '</h2><button class="icon" data-a="tab" data-v="" aria-label="Quay lại">' + ico('close') + '</button></div>';
    if (!c) h += '<label class="f">Mã phòng<input type="text" id="f_room" maxlength="4" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="4 chữ cái" style="text-transform:uppercase;letter-spacing:.15em" value="' + esc(form.room) + '"></label>';
    h += '<label class="f">Tên của bạn<input type="text" id="f_name" maxlength="18" autocomplete="nickname" placeholder="Tên mọi người hay gọi" value="' + esc(form.name) + '"></label>' +
      '<label class="f">PIN 4 số<input type="tel" id="f_pin" maxlength="4" inputmode="numeric" autocomplete="off" placeholder="Bạn tự đặt" value="' + esc(form.pin) + '"></label>' +
      '<p class="small dim">Lỡ thoát ra thì nhập lại đúng tên và PIN này để vào tiếp.</p>';
    if (c) h += '<label class="tog"><span>Tôi chỉ làm quản trò<small>Bạn thấy hết vai và điều khiển ván, không tham gia chơi. Đổi lại được trong phòng chờ.</small></span><input type="checkbox" id="f_mod" data-c="fmod"' + (form.mod ? ' checked' : '') + '></label>';
    h += error + '<button class="btn pri full" data-a="' + (c ? 'create' : 'join') + '"' + dis + '>' + (form.busy ? 'Đang kết nối...' : c ? 'Tạo phòng' : 'Vào phòng') + '</button></section>';
  }
  app.innerHTML = h + '</main>';
}

/* ---------- Khung chung ---------- */
function theme() {
  switch (V.phase) {
    case 'witch': return 't-witch';
    case 'vote': case 'defense': case 'verdict': case 'hunter': return 't-vote';
    case 'day': case 'news': return 't-day';
    case 'end': return V.winner === 'wolf' ? '' : 't-day';
  }
  return '';
}
/* Không vẽ lại khi ngón tay đang chạm, nếu không cú chạm sẽ bị mất */
let down = false, redrawLater = false, lastHtml = '';
document.addEventListener('pointerdown', () => { down = true; }, true);
for (const n of ['pointerup', 'pointercancel']) document.addEventListener(n, () => setTimeout(() => {
  down = false;
  if (redrawLater) { redrawLater = false; render(); }
}, 60), true);

function render() {
  if (!V) return;
  if (down) { redrawLater = true; return; }
  document.body.className = theme();
  const html = V.phase === 'lobby' ? lobby() : V.phase === 'end' ? ending() : game();
  if (html !== lastHtml || app.dataset.fresh) {
    const old = $('chatin'), text = old ? old.value : '', typing = old && document.activeElement === old;
    app.innerHTML = lastHtml = html;
    if (app.dataset.fresh) { delete app.dataset.fresh; app.querySelector('.wrap')?.classList.add('enter'); }
    const box = $('chatin');
    if (box) { box.value = text; if (typing) box.focus(); }
    const log = app.querySelector('.chat');
    if (log) log.scrollTop = log.scrollHeight;
    if (V.phase === 'lobby') drawQr();
  }
  clock();
  if (sheetFn && dlg.open) { const top = sheet.scrollTop; sheet.innerHTML = sheetFn(); sheet.scrollTop = top; }
}
const link = () => location.origin + location.pathname + '?room=' + V.code;

/* ---------- Phòng chờ ---------- */
let qrFor = '', qrSvg = '';
function drawQr() {
  const url = link();
  if (qrFor !== url) try {
    const q = qrcode(0, 'M');
    q.addData(url); q.make();
    qrSvg = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); qrFor = url;
  } catch { return; }
  $('qr').innerHTML = qrSvg;
}
function seg(key, val, opts, dis) {
  return '<div class="seg">' + opts.map(([v, t]) => '<button data-a="set" data-k="' + key + '" data-v="' + v + '" aria-pressed="' + (v === val) + '"' + (dis ? ' disabled' : '') + '>' + t + '</button>').join('') + '</div>';
}
const balText = (b) => b > 7 ? 'Nghiêng về Dân' : b > 4 ? 'Hơi nghiêng về Dân' : b < -7 ? 'Nghiêng về Sói' : b < -4 ? 'Hơi nghiêng về Sói' : 'Cân bằng';
const LEVEL_NOTE = { easy: 'Ít vai, đêm đầu không ai bị loại, lật vai khi chết. Hợp nhóm mới chơi lần đầu.', mid: 'Đủ các vai kinh điển, hòa phiếu thì bỏ lại một lần.', wild: 'Có Sói Con, Kẻ Phản Bội, Chú Hề, Bán Sói. Khi chết chỉ lộ là Sói hay không.' };
const TIMES = [['tNight', 'Ban đêm', 5], ['tWitch', 'Phù Thủy', 5], ['tDay', 'Thảo luận', 30], ['tVote', 'Bỏ phiếu', 5], ['tDefense', 'Biện hộ', 5], ['tVerdict', 'Phán quyết', 5], ['tHunter', 'Thợ Săn', 5]];

function lobby() {
  const st = V.set, host = V.me.host, n = seats().length, d = V.deck;
  let h = '<main class="wrap' + (host ? ' hasbar' : '') + '"><div class="row between"><h1 class="disp" style="font-size:28px">Phòng chờ</h1><div class="row"><button class="icon" data-a="rules" aria-label="Luật chơi">' + ico('book') + '</button><button class="icon" data-a="menu" aria-label="Menu">' + ico('menu') + '</button></div></div>';
  h += '<section class="card"><div class="row between"><div class="grow"><p class="small dim">Mã phòng</p><div class="code">' + V.code + '</div></div><div class="qr" id="qr" role="img" aria-label="Mã QR vào phòng"></div></div><button class="btn full" data-a="copy">Chép link mời</button></section>';

  h += '<section class="card"><div class="row between"><h2>Người chơi</h2><b class="disp" style="font-size:22px">' + n + '/' + MAX_PLAYERS + '</b></div><ul class="people">' + V.players.map((p) => {
    const mine = p.id === V.me.id, sub = [p.mod ? 'Quản trò' : p.host ? 'Chủ phòng' : p.bot ? 'Người máy' : '', mine ? 'bạn' : '', p.games ? 'thắng ' + p.wins + '/' + p.games : ''].filter(Boolean).join(', ');
    const inner = '<span class="av">' + initial(p.name) + '</span><span class="nm"><span>' + esc(p.name) + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '</span>' + (host && on && !p.bot ? '<span class="dot' + (mine || on.includes(p.id) ? '' : ' off') + '" title="Kết nối"></span>' : '');
    return '<li>' + (host && !mine ? '<button class="pp" data-a="who" data-v="' + p.id + '">' + inner + '</button>' : '<div class="pp">' + inner + '</div>') + '</li>';
  }).join('') + '</ul>';
  if (host) h += '<div class="row"><button class="btn sm grow" data-a="bot" data-v="1"' + (n >= MAX_PLAYERS ? ' disabled' : '') + '>Thêm người máy</button><button class="btn sm grow" data-a="bot" data-v=""' + (V.players.some((p) => p.bot) ? '' : ' disabled') + '>Bớt người máy</button></div>';
  h += claimBox() + '</section>';

  h += '<section class="card"><h2>Nhóm của bạn</h2>';
  if (host) h += '<div><p class="small dim" style="margin-bottom:6px">Bạn tham gia với vai trò</p><div class="seg"><button data-a="mode" data-v="" aria-pressed="' + !V.me.mod + '">Vừa chơi vừa giữ nhịp</button><button data-a="mode" data-v="1" aria-pressed="' + !!V.me.mod + '">Chỉ làm quản trò</button></div></div>';
  h += '<div><p class="small dim" style="margin-bottom:6px">Độ quen trò</p>' + seg('level', st.level, [['easy', 'Người mới'], ['mid', 'Đã quen'], ['wild', 'Hỗn loạn']], !host) + '<p class="small dim" style="margin-top:6px">' + LEVEL_NOTE[st.level] + '</p></div>' +
    '<div><p class="small dim" style="margin-bottom:6px">Nhịp chơi</p>' + seg('pace', st.pace, [['fast', 'Nhanh'], ['mid', 'Vừa'], ['slow', 'Thong thả']], !host) + '<p class="small dim" style="margin-top:6px">Đêm ' + st.tNight + ' giây, thảo luận tối đa ' + mmss(st.tDay) + ', bỏ phiếu ' + st.tVote + ' giây.</p></div></section>';

  h += '<section class="card"><div class="row between"><h2>Bộ vai</h2><b>' + balText(V.balance) + '</b></div><div><div class="meter" aria-hidden="true"><i style="left:' + Math.max(3, Math.min(97, 50 - V.balance * 3.33)) + '%"></i></div><div class="row between small dim" style="margin-top:7px"><span>Lợi cho Dân</span><span>Lợi cho Sói</span></div></div>';
  if (!V.custom && n < MIN_PLAYERS) h += '<p class="small dim">Bộ vai gợi ý cho ' + MIN_PLAYERS + ' người. Có thêm người thì tự đổi theo.</p>';
  h += '<div>' + ORDER.map((r) => {
    const c = d[r] || 0;
    if (!host && c <= 0) return '';
    if (r === 'villager') return '<div class="step">' + ico(r) + '<span class="t">' + R[r].name + '<small>Tự lấp số ghế còn lại</small></span><output>' + Math.max(0, c) + '</output></div>';
    const btn = (add, off) => host ? '<button class="icon" data-a="deck" data-v="' + r + '" data-d="' + (add ? 1 : '') + '" aria-label="' + (add ? 'Thêm ' : 'Bớt ') + R[r].name + '"' + (off ? ' disabled style="opacity:.35"' : '') + '>' + (add ? '+' : '-') + '</button>' : '';
    return '<div class="step' + (c ? '' : ' zero') + '">' + ico(r) + '<span class="t">' + R[r].name + '<small>' + R[r].short + '</small></span>' + btn(false, !c) + '<output>' + c + '</output>' + btn(true, c >= R[r].max) + '</div>';
  }).join('') + '</div>' + (V.custom && host ? '<button class="btn sm" data-a="deckreset">Dùng lại bộ vai gợi ý</button>' : '') + '</section>';

  if (!host) return h + '<p class="dim" style="text-align:center">Chờ chủ phòng bắt đầu. Trong lúc đó, bạn xem trước luật và các vai nhé.</p></main>';

  h += '<section class="card"><details data-d="adv"' + (openD.adv ? ' open' : '') + '><summary>Tinh chỉnh luật và thời gian</summary><div>' +
    tog('auto', 'Tự chuyển nhịp', 'Hết giờ hoặc mọi người xong thì tự sang bước kế. Tắt đi thì chủ phòng tự bấm.') +
    tog('trial', 'Có biện hộ và phán quyết', 'Người bị đề cử được nói, rồi làng bỏ phiếu loại hay tha.') +
    tog('calm', 'Đêm đầu bình yên', 'Đêm 1 Sói chỉ nhận mặt nhau, không ai bị cắn.') +
    tog('openVote', 'Phiếu công khai', 'Khi chốt phiếu sẽ hiện ai bầu cho ai.') +
    tog('guardSelf', 'Bảo Vệ được tự che chở') +
    tog('guardRepeat', 'Bảo Vệ được chọn một người hai đêm liền') +
    tog('deadSee', 'Người bị loại xem được mọi vai', 'Tắt nếu nhóm hay nhắc bài.') +
    tog('shrink', 'Rút ngắn thảo luận khi ít người', 'Thời gian giảm theo số người còn sống.') +
    '<div class="step"><span class="t">Khi bị loại, lật vai</span></div>' + seg('reveal', st.reveal, [['role', 'Lật vai'], ['team', 'Sói hay không'], ['none', 'Giữ kín']]) +
    '<div class="step" style="margin-top:8px;border:0"><span class="t">Khi hòa phiếu</span></div>' + seg('tie', st.tie, [['none', 'Không ai bị loại'], ['revote', 'Bỏ phiếu lại']]) +
    '<div style="margin-top:12px">' + TIMES.map(([k, t, by]) => '<div class="step"><span class="t">' + t + '</span><button class="icon" data-a="time" data-k="' + k + '" data-v="' + -by + '" aria-label="Giảm giờ ' + t + '">-</button><output style="min-width:58px">' + mmss(st[k]) + '</output><button class="icon" data-a="time" data-k="' + k + '" data-v="' + by + '" aria-label="Tăng giờ ' + t + '">+</button></div>').join('') + '</div></div></details></section>';
  return h + '</main><div class="bar"><div class="in" style="align-items:center"><span style="flex:1;font-size:14px;line-height:1.35">' + (V.problem ? esc(V.problem) : 'Đủ người rồi. Bắt đầu là chia vai ngay.') + '</span><button class="pri" style="flex:none;padding:4px 20px;font-size:16px" data-a="start"' + (V.problem ? ' disabled' : '') + '>Bắt đầu ván</button></div></div>';
}
function tog(k, t, s) { return '<label class="tog"><span>' + t + (s ? '<small>' + s + '</small>' : '') + '</span><input type="checkbox" data-c="set" data-k="' + k + '"' + (V.set[k] ? ' checked' : '') + '></label>'; }
function claimBox() { return hostGone && !V.me.host ? '<div class="say">Chủ phòng đang mất kết nối. <button class="btn sm" data-a="claim" style="margin-top:8px">Nhận cầm nhịp thay</button></div>' : ''; }

/* ---------- Trong ván ---------- */
function heading() {
  let t = TITLE[V.phase], s = 'Vòng ' + V.night;
  switch (V.phase) {
    case 'night': t = 'Đêm ' + V.night; s = V.calm ? 'Đêm bình yên' : 'Cả làng đi ngủ'; break;
    case 'witch': s = 'Đêm ' + V.night; break;
    case 'news': t = { dawn: 'Trời sáng', lynch: 'Kết quả', shot: 'Tiếng súng' }[V.news.kind]; s = 'Ngày ' + V.night; break;
    case 'day': s = 'Ngày ' + V.night; break;
    case 'reveal': s = 'Ván ' + V.gameNo + ', phòng ' + V.code; break;
  }
  const live = seats().filter((p) => p.alive).length;
  return '<header class="sky"><div class="in"><div class="orb" id="orb"><svg viewBox="0 0 104 104" aria-hidden="true"><circle cx="52" cy="52" r="40" fill="currentColor"/><circle cx="52" cy="52" r="48" fill="none" stroke="currentColor" stroke-width="5" stroke-dasharray="301.6" id="ring" stroke-linecap="round"/></svg><b id="time" role="timer"></b></div><div style="flex:1;min-width:0"><p class="sub">' + s + '</p><h1>' + t + '</h1><p class="sub">Còn ' + live + ' người<span id="wait"></span></p></div><div style="display:flex;flex-direction:column;gap:6px"><button class="icon" data-a="rules" aria-label="Luật chơi">' + ico('book') + '</button><button class="icon" data-a="menu" aria-label="Menu">' + ico('menu') + '</button></div></div>' + ROOF + '</header>';
}
function game() {
  const { host, mod } = V.me;
  const guide = host ? '<section class="card"><p class="small dim">Lời dẫn</p><p style="font-weight:600">' + esc(script()) + '</p>' + (TIPS[V.phase] ? '<p class="small dim">' + TIPS[V.phase] + '</p>' : '') + '<label class="tog" style="border:0;padding:0;min-height:40px"><span>Máy đọc lời dẫn thành tiếng</span><input type="checkbox" data-c="voice"' + (voice ? ' checked' : '') + '></label></section>' : '';
  let h = heading() + '<main class="wrap' + (host ? ' hasbar' : '') + '">';
  if (mod) h += guide;
  if (V.news) h += '<section class="card">' + V.news.lines.map((l, i) => '<p' + (i ? '' : ' class="disp" style="font-size:22px"') + '>' + esc(l) + '</p>').join('') + '</section>';
  if (V.voteNote && V.voteNote.length) h += '<section class="card small">' + V.voteNote.map((l) => '<p>' + esc(l) + '</p>').join('') + '</section>';
  h += action();
  if (!mod) h += guide + myRole();
  h += chatBox() + roster() + (claimBox() ? '<section class="card">' + claimBox() + '</section>' : '');
  if (V.log.length) h += '<section class="card"><details data-d="log"' + (openD.log ? ' open' : '') + '><summary>Diễn biến</summary>' + logList() + '</details></section>';
  h += '</main>';
  if (host) h += '<nav class="bar" aria-label="Điều khiển nhịp"><div class="in"><button data-a="pause">' + (V.paused ? 'Tiếp tục' : 'Tạm dừng') + '</button><button data-a="more">+30 giây</button><button data-a="players">Người chơi</button><button class="pri" data-a="next">Bước kế</button></div></nav>';
  return h;
}
const wolfSide = (r) => R[r].side === 'wolf';
const sideName = (r) => ({ village: 'Phe Dân Làng', wolf: 'Phe Sói', jester: 'Chơi một mình' }[R[r].side]);
function myRole() {
  const r = V.me.role;
  if (!r || (V.phase === 'reveal' && !peek)) return '';
  let h = '<section class="card secret">';
  if (!peek) return h + '<button class="peek" data-a="peek" aria-expanded="false"><span class="role"><span class="pic">' + ico('moon') + '</span></span><span><b>Vai và ghi chú của bạn</b><br><span class="small dim">Chạm để xem, chạm lần nữa để che lại</span></span></button></section>';
  h += '<button class="peek" data-a="peek" aria-expanded="true"><span class="role' + (wolfSide(r) ? ' wolfside' : '') + '"><span class="pic">' + ico(r) + '</span></span><span><span class="small dim">' + sideName(r) + '</span><br><b class="disp" style="font-size:25px">' + R[r].name + '</b></span></button><p>' + R[r].short + '</p><p class="small dim">' + R[r].how + '</p>';
  if (!V.all && wolfSide(r)) {
    const pack = seats().filter((p) => p.id !== V.me.id && p.alive && (p.role === 'wolf' || p.role === 'cub'));
    h += '<p><b>' + (r === 'minion' ? 'Sói là: ' : 'Đồng bọn: ') + '</b>' + (pack.length ? pack.map((p) => esc(p.name)).join(', ') : 'không còn ai khác') + '</p>';
  }
  if (V.me.notes.length) h += '<ul class="notes">' + V.me.notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul>';
  return h + '</section>';
}

const ASK = {
  wolf: ['Chọn người để cắn', 'Chốt'], seer: ['Chọn người để soi', 'Soi'], guard: ['Chọn người để che chở', 'Chốt'],
  cupid: ['Chọn hai người để ghép đôi', 'Ghép đôi'], suspect: ['Bạn nghi ai nhất?', 'Chốt'],
  vote: ['Bạn đề cử loại ai?', 'Bỏ phiếu'], hunter: ['Bạn bắn ai?', 'Bắn']
};
function grid(ids, chosen, pack = {}) {
  return '<ul class="people">' + ids.map((id) => {
    const p = P(id), hit = chosen.includes(id), who = Object.keys(pack).filter((k) => pack[k].includes(id)).map((k) => P(k).name);
    return '<li><button class="pp' + (hit ? ' on' : '') + '" data-a="pick" data-v="' + id + '" aria-pressed="' + hit + '"><span class="av">' + initial(p.name) + '</span><span class="nm"><span>' + esc(p.name) + '</span>' + (id === V.me.id ? '<small>bạn</small>' : '') + (who.length ? '<small>' + esc(who.join(', ')) + ' chọn</small>' : '') + '</span></button></li>';
  }).join('') + '</ul>';
}
function action() {
  if (V.me.mod) return modPanel();
  const p = V.prompt, box = (t) => '<section class="card">' + t + '</section>';
  if (!p) {
    if (V.phase === 'news') return '';
    if (!V.me.alive) return box('<h2>Bạn đã bị loại</h2><p class="dim">' + (V.set.deadSee ? 'Giờ bạn xem được mọi vai. ' : '') + 'Giữ bí mật và theo dõi tiếp nhé.</p>');
    if (V.phase === 'witch') return box('<h2>Đêm khuya tĩnh lặng</h2><p class="dim">Chờ một chút, trời sắp sáng.</p>');
    if (V.phase === 'hunter') return box('<h2>Thợ Săn đang ngắm</h2><p class="dim">Cả làng nín thở.</p>');
    if (V.phase === 'defense') return box('<h2>' + esc(P(V.accused).name) + ' đang biện hộ</h2><p class="dim">Lắng nghe, sau đó làng quyết định loại hay tha.</p>');
    if (V.phase === 'verdict' && V.accused === V.me.id) return box('<h2>Làng đang quyết định số phận của bạn</h2>');
    if (V.me.noVote) return box('<h2>Bạn không còn quyền bỏ phiếu</h2><p class="dim">Bạn vẫn được thảo luận bình thường.</p>');
    return '';
  }
  if (p.kind === 'reveal') {
    if (!peek) return box('<h2>Vai của bạn đã sẵn sàng</h2><p>Che màn hình khỏi người bên cạnh rồi lật bài.</p><button class="btn pri full" data-a="peek">Lật bài</button>');
    return box(p.done ? '<h2>Đã nhớ vai</h2><p class="dim">Chờ mọi người xem xong. Bạn nên che vai lại.</p>' : '<h2>Nhớ kỹ vai của bạn</h2><button class="btn pri full" data-a="ready">Tôi đã nhớ vai</button>');
  }
  if (p.kind === 'day') return box('<h2>Ai là Sói?</h2><p>Thảo luận, hỏi dồn, đổ tội. Khi hơn một nửa số người sẵn sàng thì sang bỏ phiếu sớm.</p><button class="btn full' + (p.done ? '' : ' pri') + '" data-a="ready">' + (p.done ? 'Chưa muốn bỏ phiếu nữa' : 'Sẵn sàng bỏ phiếu') + '</button>');
  if (p.kind === 'defense') return box('<h2>Đến lượt bạn biện hộ</h2><p>Hãy thuyết phục cả làng tha cho bạn.</p>' + (p.done ? '<p class="dim">Đang chuyển sang phán quyết.</p>' : '<button class="btn pri full" data-a="ready">Tôi nói xong rồi</button>'));
  if (p.kind === 'verdict') {
    const c = p.cur && p.cur[0];
    return box('<h2>Loại hay tha ' + esc(P(V.accused).name) + '?</h2><div class="seg"><button style="min-height:60px" data-a="verdict" data-v="die" aria-pressed="' + (c === 'die') + '">Loại</button><button data-a="verdict" data-v="live" aria-pressed="' + (c === 'live') + '">Tha</button></div><p class="small dim">' + (c ? 'Đã ghi nhận. Bạn đổi được đến khi hết giờ.' : 'Không chọn thì không tính phiếu.') + '</p>');
  }
  if (p.kind === 'witch') return box(witchPanel(p));
  if (p.locked) {
    if (p.kind === 'seer') return box('<p class="result ' + (p.result ? 'wolfc' : 'good') + '">' + esc(P(p.cur[0]).name) + (p.result ? ' là Sói' : ' không phải Sói') + '</p><p class="dim">Kết quả đã lưu trong ghi chú của bạn.</p>');
    return box('<h2>Đã ghép đôi</h2><p>' + esc(names(p.cur)) + ' giờ là một cặp.</p>');
  }
  const skipped = p.cur && p.cur[0] === 'skip', done = p.cur && !skipped && same(p.cur, sel);
  let h = '<h2>' + (p.kind === 'wolf' && p.need > 1 ? 'Đêm báo thù: chọn hai người để cắn' : ASK[p.kind][0]) + '</h2>';
  if (p.kind === 'suspect') h += '<p class="small dim">' + (['wolf', 'cub'].includes(V.me.role) ? 'Đêm nay chưa được cắn ai. Chọn đại một người để che mắt người bên cạnh.' : 'Lựa chọn này chỉ để tính giải "Linh cảm nhạy nhất" cuối ván.') + '</p>';
  if (p.kind === 'wolf') h += '<p class="small dim">Bầy Sói cần thống nhất. Hết giờ thì theo số đông.</p>';
  if (!p.targets.length) return box(h + '<p class="dim">Không có ai để chọn.</p>');
  h += grid(p.targets, sel, p.pack) + '<div class="row">' +
    (p.skip ? '<button class="btn grow" data-a="skip">' + (skipped ? 'Đã bỏ qua' : p.kind === 'hunter' ? 'Không bắn' : 'Bỏ qua') + '</button>' : '') +
    '<button class="btn pri grow" data-a="confirm"' + (sel.length !== p.need || done || sel[0] === 'skip' ? ' disabled' : '') + '>' + (done ? 'Đã chốt' : ASK[p.kind][1]) + '</button></div>';
  if (p.cur) h += '<p class="small dim">Bạn đổi được lựa chọn đến khi hết giờ.</p>';
  return box(h);
}
function witchPanel(p) {
  if (p.cur) return '<h2>Phù Thủy đã quyết định</h2><p class="dim">' + ([p.cur.heal ? 'Đã cứu ' + esc(P(p.cur.heal).name) + '.' : '', p.cur.poison ? 'Đã hạ độc ' + esc(P(p.cur.poison).name) + '.' : ''].join(' ').trim() || 'Bạn không dùng bình nào.') + '</p>';
  if (!p.heal && !p.poison) return '<h2>Bạn đã dùng hết thuốc</h2><p class="dim">Chờ trời sáng nhé.</p>';
  let h = '<h2>Phù Thủy, bạn dùng thuốc không?</h2>';
  if (!p.heal) h += '<p class="dim">Bình cứu đã dùng nên bạn không biết ai bị cắn.</p>';
  else if (!p.victims.length) h += '<p>Đêm nay Sói không cắn ai.</p>';
  else h += '<p>Đêm nay Sói cắn <b>' + esc(names(p.victims)) + '</b>.</p>' + p.victims.map((id) => { const hit = witch.heal === id; return '<button class="btn full' + (hit ? ' pri' : '') + '" data-a="heal" data-v="' + id + '" aria-pressed="' + hit + '">' + (hit ? 'Sẽ cứu ' : 'Cứu ') + esc(P(id).name) + '</button>'; }).join('');
  h += p.poison ? '<h3>Bình độc</h3>' + grid(p.targets, witch.poison ? [witch.poison] : []) : '<p class="dim">Bình độc đã dùng.</p>';
  return h + '<button class="btn pri full" data-a="brew">' + (witch.heal || witch.poison ? 'Chốt' : 'Không dùng bình nào') + '</button>';
}
function actText(p) {
  if (V.phase === 'witch') return [p.act.heal ? 'cứu ' + P(p.act.heal).name : '', p.act.poison ? 'độc ' + P(p.act.poison).name : ''].filter(Boolean).join(', ') || 'không dùng thuốc';
  if (!Array.isArray(p.act)) return 'sẵn sàng';
  return { skip: 'bỏ qua', die: 'loại', live: 'tha' }[p.act[0]] || 'chọn ' + names(p.act);
}
function modPanel() {
  const g = V.prog;
  if (!g && !V.victims) return '';
  let h = '<section class="card"><h2>Bàn quản trò</h2>';
  if (g) h += '<p>' + (V.phase === 'witch' && !g.of ? 'Không còn Phù Thủy. Đợi vài giây rồi sang bước kế.' : g.all ? 'Mọi người đã xong.' : 'Đã xong ' + g.done + '/' + g.of + ' người.') + '</p>';
  if (V.victims) h += '<p>Sói cắn: <b>' + (V.victims.length ? esc(names(V.victims)) : 'không ai') + '</b></p>';
  return h + '</section>';
}
function chatBox() {
  if (!V.ch && !(V.me.mod && V.chat.length)) return '';
  let h = '<section class="card"><h3>' + (V.me.mod ? 'Tin nhắn của Sói và người đã loại' : V.ch === 'wolf' ? 'Hang Sói' : 'Hội người đã loại') + '</h3><div class="chat">' + (V.chat.map((c) => '<p><b>' + esc(c.n) + ':</b> ' + esc(c.t) + '</p>').join('') || '<p class="dim">Chưa có tin nhắn.</p>') + '</div>';
  if (V.ch) h += '<div class="row"><input type="text" id="chatin" class="grow" maxlength="140" placeholder="Nhắn cho cả nhóm" aria-label="Tin nhắn" autocomplete="off" enterkeyhint="send"><button class="btn pri" data-a="chat">Gửi</button></div>';
  return h + '</section>';
}
function roster() {
  return '<section class="card"><h2>Cả làng</h2><ul class="people">' + seats().map((p) => {
    const mine = p.id === V.me.id, hidden = !V.all && !peek; // vai đồng bọn và cặp đôi chỉ hiện khi đang mở vai
    const see = p.role && (!mine || !p.alive) && !(hidden && p.alive && !p.shown);
    const sub = [
      mine && 'bạn',
      see ? R[p.role].name : p.side && (p.side === 'wolf' ? 'là Sói' : 'không phải Sói'),
      p.lover && !hidden && 'cặp đôi',
      !p.alive ? (p.left ? 'rời trận' : 'đã loại') : p.done && !V.me.mod && (V.phase === 'reveal' ? 'đã xem' : 'đã bầu'),
      V.me.mod && p.act !== undefined && actText(p),
      V.accused === p.id && p.alive && 'bị đề cử'
    ].filter(Boolean);
    return '<li><div class="pp' + (p.alive ? '' : ' dead') + (see && wolfSide(p.role) ? ' wolfy' : '') + '"><span class="av">' + (see ? ico(p.role) : initial(p.name)) + '</span><span class="nm"><span>' + esc(p.name) + '</span>' + (sub.length ? '<small>' + esc(sub.join(', ')) + '</small>' : '') + '</span></div></li>';
  }).join('') + '</ul></section>';
}
function logList() {
  let last = '';
  return '<ul class="log">' + V.log.map((l) => {
    const t = (l.d ? 'Ngày ' : 'Đêm ') + l.n, head = t === last ? '' : '<li class="h">' + t + '</li>';
    last = t;
    return head + '<li' + (l.s ? ' class="s"' : '') + '>' + esc(l.t) + '</li>';
  }).join('') + '</ul>';
}

/* ---------- Kết thúc ---------- */
function ending() {
  const [title, why] = WIN[V.winner], ps = seats(), top = Math.max(0, ...ps.map((p) => p.hits || 0)), best = ps.filter((p) => top && p.hits === top);
  const icon = { village: 'villager', wolf: 'wolf', lovers: 'cupid', jester: 'jester', none: 'moon' }[V.winner];
  let h = '<header class="hero" style="padding:28px 16px 84px"><div style="font-size:104px;display:grid;place-items:center">' + ico(icon) + '</div><h1 style="font-size:42px">' + title + '</h1><p>' + why + '</p>' + ROOF + '</header><main class="wrap">';
  if (!V.me.mod) { const me = P(V.me.id); h += '<section class="card"><h2>' + (me.win ? 'Bạn thắng ván này' : V.winner === 'none' ? 'Không ai thắng' : 'Bạn thua ván này') + '</h2><p class="dim">Tổng cộng: thắng ' + me.wins + '/' + me.games + ' ván trong phòng.</p></section>'; }
  if (V.me.host) h += '<section class="card"><button class="btn pri full" data-a="again">Về phòng chờ, chơi ván mới</button></section>';
  else if (claimBox()) h += '<section class="card">' + claimBox() + '</section>';
  h += '<section class="card"><h2>Lật bài</h2><ul class="people">' + [...ps].sort((a, b) => b.win - a.win).map((p) => '<li><div class="pp' + (wolfSide(p.role) ? ' wolfy' : '') + '"><span class="av">' + ico(p.role) + '</span><span class="nm"><span>' + esc(p.name) + '</span><small>' + R[p.role].name + (p.orig !== p.role ? ' (vốn là ' + R[p.orig].name + ')' : '') + (p.lover ? ', cặp đôi' : '') + '</small><small>' + (p.win ? 'Thắng' : 'Thua') + ', ' + (p.alive ? 'sống sót' : esc(p.cause)) + '</small></span></div></li>').join('') + '</ul></section>';
  if (best.length) h += '<section class="card"><h3>Linh cảm nhạy nhất</h3><p>' + esc(best.map((p) => p.name).join(', ')) + ' nghi trúng Sói ' + top + ' đêm.</p></section>';
  return h + '<section class="card"><h2>Toàn bộ diễn biến</h2>' + logList() + '</section><button class="btn full" data-a="menu">Menu</button></main>';
}

/* ---------- Bảng trượt ---------- */
function openSheet(fn) { sheetFn = fn; sheet.innerHTML = fn(); if (!dlg.open) dlg.showModal(); sheet.scrollTop = 0; }
function closeSheet() { sheetFn = null; if (dlg.open) dlg.close(); }
const sheetTop = (t) => '<div class="row between top"><h2>' + t + '</h2><button class="icon" data-a="close" aria-label="Đóng">' + ico('close') + '</button></div>';
let ruleTab = 'how';
function rules() {
  const st = V ? V.set : null, li = (a) => '<ul class="b">' + a.map((x) => '<li>' + x + '</li>').join('') + '</ul>';
  let h = sheetTop('Luật chơi') + '<div class="seg">' + [['how', 'Cách chơi'], ['roles', 'Vai trò'], ['host', 'Quản trò']].map(([v, t]) => '<button data-a="rt" data-v="' + v + '" aria-pressed="' + (v === ruleTab) + '">' + t + '</button>').join('') + '</div>';
  if (ruleTab === 'how') {
    h += '<p>Trong làng có Sói trà trộn. Dân phải tìm và loại hết Sói. Sói phải giấu mình và loại dần Dân. Không ai biết chắc ai là ai.</p><h3>Một vòng chơi</h3><ol>' +
      '<li><b>Đêm:</b> ai cũng thao tác trên điện thoại cùng lúc. Sói chọn người để cắn, các vai đặc biệt dùng năng lực, Dân chọn người mình nghi.</li>' +
      '<li><b>Đêm khuya:</b> Phù Thủy quyết định dùng thuốc.</li><li><b>Trời sáng:</b> hệ thống báo ai bị loại trong đêm.</li>' +
      '<li><b>Thảo luận:</b> cả làng tranh luận trực tiếp. Hơn một nửa sẵn sàng thì bỏ phiếu sớm.</li><li><b>Bỏ phiếu:</b> mỗi người đề cử một người hoặc bỏ qua.</li>' +
      '<li><b>Biện hộ và phán quyết:</b> người bị đề cử nhiều nhất được nói, rồi làng chọn Loại hay Tha. Bằng phiếu là được tha.</li></ol>' +
      '<h3>Ai thắng</h3>' + li(['<b>Dân Làng</b> thắng khi mọi con Sói bị loại.', '<b>Phe Sói</b> thắng khi số Sói bằng hoặc nhiều hơn số người còn lại.', '<b>Chú Hề</b> thắng một mình nếu bị làng bỏ phiếu loại.', '<b>Cặp đôi</b> một Sói một không phải Sói chỉ thắng khi còn lại đúng hai người họ. Cặp cùng phe thì thắng theo phe.']) + '<p class="small dim">Người đã bị loại vẫn thắng nếu phe mình thắng.</p>' +
      '<h3>Giữ cho vui</h3>' + li(['Không cho người khác xem màn hình. Được nói dối về vai của mình.', 'Bị loại rồi thì không nhắc bài, kể cả bằng nét mặt.', 'Ban đêm giữ im lặng.']);
    if (st) h += '<h3>Luật riêng của phòng này</h3>' + li([
      st.calm ? 'Đêm đầu bình yên, không ai bị cắn.' : 'Sói được cắn ngay đêm đầu.',
      { role: 'Bị loại thì lật vai.', team: 'Bị loại chỉ lộ là Sói hay không.', none: 'Bị loại vẫn giữ kín vai.' }[st.reveal],
      st.tie === 'revote' ? 'Hòa phiếu thì bỏ phiếu lại một lần.' : 'Hòa phiếu thì không ai bị loại.',
      st.trial ? 'Có biện hộ và phán quyết.' : 'Người nhiều phiếu nhất bị loại ngay, không có biện hộ.',
      st.openVote ? 'Phiếu bầu được công khai khi chốt.' : 'Phiếu kín, chỉ hiện số lượng.',
      'Bảo Vệ ' + (st.guardSelf ? 'được' : 'không được') + ' tự che chở và ' + (st.guardRepeat ? 'được' : 'không được') + ' chọn một người hai đêm liền.']);
  } else if (ruleTab === 'roles') {
    const use = V ? ORDER.filter((r) => V.deck[r] > 0) : [], rest = ORDER.filter((r) => !use.includes(r));
    const card = (r) => '<div class="role' + (wolfSide(r) ? ' wolfside' : '') + '"><span class="pic">' + ico(r) + '</span><div><h3>' + R[r].name + (use.length && V.deck[r] > 1 ? ' x' + V.deck[r] : '') + '</h3><p class="small dim">' + sideName(r) + '</p><p>' + R[r].short + '</p><p class="small dim">' + R[r].how + '</p></div></div>';
    if (use.length) h += '<h2>Có trong ván này</h2>' + use.map(card).join('') + (rest.length ? '<h2>Các vai khác</h2>' : '');
    h += rest.map(card).join('');
  } else {
    h += '<h3>Hai cách cầm nhịp</h3>' + li(['<b>Vừa chơi vừa giữ nhịp:</b> chủ phòng cũng nhận vai và không thấy bí mật của ai. Hệ thống tự chuyển bước, bạn chỉ can thiệp khi cần.', '<b>Chỉ làm quản trò:</b> bạn thấy mọi vai và mọi lựa chọn, đọc lời dẫn, điều khiển từng bước. Chọn cách này khi có người muốn dẫn trò.']) +
      '<h3>Thanh điều khiển</h3>' + li(['<b>Tạm dừng</b> khi có người đi lấy nước hoặc mất mạng.', '<b>+30 giây</b> khi tranh luận đang hay.', '<b>Bước kế</b> để bỏ qua thời gian còn lại. Ai chưa chọn thì tính là không chọn.', '<b>Người chơi</b> để cho rời trận hoặc nhường quyền chủ phòng.']) +
      '<h3>Chọn vai cho nhóm</h3>' + li(['Lần đầu chơi: chọn "Người mới". Chơi một ván rồi hãy thêm vai.', 'Từ 5 đến 6 người: 1 Sói. Từ 7 đến 10: 2 Sói. Từ 11 đến 14: 3 Sói. Từ 15: 3 đến 4 Sói.', 'Nhóm trầm: bật phiếu công khai và rút ngắn thảo luận. Nhóm nói nhiều: chọn nhịp "Thong thả".', 'Dân thua liên tục: thêm Phù Thủy hoặc Thợ Săn. Sói thua liên tục: thêm Bán Sói hoặc Kẻ Phản Bội.']) + '<p class="small dim">Thước cân bằng là ước lượng theo vai, chưa tính trình độ của từng người.</p>';
  }
  return h;
}
function menu() {
  let h = sheetTop('Menu') + '<label class="tog" style="border:0"><span>Âm báo khi chuyển nhịp</span><input type="checkbox" data-c="sound"' + (sound ? ' checked' : '') + '></label>';
  if (V.me.host && inGame()) h += tog('auto', 'Tự chuyển nhịp', 'Tắt để bạn tự bấm "Bước kế".') + '<button class="btn full" data-a="ask" data-v="stop">Hủy ván, về phòng chờ</button>';
  return h + '<button class="btn full" data-a="rules">Luật chơi</button><button class="btn full" data-a="ask" data-v="leave">Rời phòng</button>';
}
function people() {
  return sheetTop('Người chơi') + '<ul class="people">' + V.players.filter((p) => p.id !== V.me.id && !p.left).map((p) => '<li><button class="pp" data-a="who" data-v="' + p.id + '"><span class="nm"><span>' + esc(p.name) + '</span><small>' + (p.bot ? 'người máy' : on && !on.includes(p.id) ? 'mất kết nối' : 'đang kết nối') + (p.alive ? '' : ', đã loại') + '</small></span></button></li>').join('') + '</ul>';
}
function who(id) {
  const p = P(id);
  return sheetTop(esc(p.name)) + (p.bot ? '' : '<button class="btn full" data-a="do" data-o="transfer" data-v="' + id + '">Nhường quyền chủ phòng</button>') + '<button class="btn full" data-a="do" data-o="kick" data-v="' + id + '">' + (inGame() && p.alive ? 'Cho rời trận (tính như bị loại)' : 'Mời ra khỏi phòng') + '</button>';
}
function ask(what) {
  const [t, note, yes] = {
    stop: ['Hủy ván đang chơi?', 'Mọi người về phòng chờ, ván này không tính.', 'Hủy ván'],
    leave: ['Rời phòng?', inGame() && V.me.alive && !V.me.mod ? 'Bạn sẽ bị tính là rời trận và không chơi tiếp ván này được.' : 'Bạn có thể vào lại bằng mã phòng khi có ván mới.', 'Rời phòng'],
    next: ['Sang bước kế ngay?', 'Vẫn còn người chưa chọn. Ai chưa chọn sẽ tính là không chọn.', 'Sang bước kế']
  }[what];
  return sheetTop(t) + '<p>' + note + '</p><button class="btn pri full" data-a="do" data-o="' + what + '">' + yes + '</button><button class="btn full" data-a="close">Quay lại</button>';
}

/* ---------- Đồng hồ ---------- */
function clock() {
  const t = $('time');
  if (!t || !V) return;
  const left = V.paused || V.endsAt - serverNow(), total = Math.max(1, V.endsAt - V.startAt, V.paused);
  t.textContent = mmss(left / 1000);
  $('ring').setAttribute('stroke-dashoffset', String(301.6 * (1 - Math.max(0, Math.min(1, left / total)))));
  $('orb').classList.toggle('low', !V.paused && left < 10000 && left > 0);
  $('wait').textContent = V.paused ? ', đang tạm dừng'
    : left <= 0 ? (V.set.auto ? ', đang chuyển nhịp' : ', hết giờ, chờ quản trò')
    : V.prog && V.phase !== 'defense' && V.phase !== 'hunter' ? ', xong ' + V.prog.done + '/' + V.prog.of : '';
}
setInterval(clock, 250);

/* ---------- Sự kiện ---------- */
const sent = (pick) => ({ guess(v) { if (v.prompt && !['seer', 'cupid'].includes(v.prompt.kind)) v.prompt.cur = pick; } });
const ACTIONS = {
  tab(v) { readForm(); form.tab = v; form.err = ''; home(); },
  create() { enter('create'); },
  join() { enter('join'); },
  rules() { openSheet(rules); },
  rt(v) { ruleTab = v; openSheet(rules); },
  menu() { openSheet(menu); },
  players() { openSheet(people); },
  close: closeSheet,
  who(v) { openSheet(() => who(v)); },
  ask(v) { openSheet(() => ask(v)); },
  do(v, b) { closeSheet(); cmd(b.dataset.o, { id: v }); },
  copy,
  bot(v) { cmd('bots', { add: !!v }); },
  mode(v) { cmd('mode', { mod: !!v }); },
  set(v, b) { cmd('set', { key: b.dataset.k, val: v }, { guess(x) { x.set[b.dataset.k] = v; } }); },
  time(v, b) { const k = b.dataset.k, val = Math.max(5, V.set[k] + Number(v)); cmd('set', { key: k, val }, { guess(x) { x.set[k] = val; } }); },
  deck(v, b) {
    const by = b.dataset.d ? 1 : -1;
    cmd('deck', { role: v, add: by > 0 }, { guess(x) { x.deck[v] = (x.deck[v] || 0) + by; x.deck.villager -= by; x.custom = true; } });
  },
  deckreset() { cmd('deck', { reset: true }); },
  start() { wake(); cmd('start'); },
  again() { cmd('again'); },
  claim() { cmd('claim', {}, { done() { hostGone = false; } }); },
  pause() { cmd('pause'); },
  more() { cmd('more'); },
  next() {
    const g = V.prog;
    if (g && !g.all && g.done < g.of && V.phase !== 'day' && V.phase !== 'defense') openSheet(() => ask('next')); else cmd('next');
  },
  peek() { peek = !peek; render(); },
  ready() { cmd('act', {}, { guess(x) { if (x.prompt) x.prompt.done = !x.prompt.done; } }); },
  pick(id) {
    const p = V.prompt;
    if (!p) return;
    if (p.kind === 'witch') { witch.poison = witch.poison === id ? '' : id; if (witch.heal === id) witch.heal = ''; return render(); }
    sel = sel.filter((x) => x !== 'skip');
    if (sel.includes(id)) sel = sel.filter((x) => x !== id);
    else sel = [...sel, id].slice(-p.need);
    render();
  },
  heal(id) { witch.heal = witch.heal === id ? '' : id; if (witch.poison === id) witch.poison = ''; render(); },
  confirm() { cmd('act', { pick: sel }, sent([...sel])); },
  skip() { sel = []; cmd('act', { pick: ['skip'] }, sent(['skip'])); },
  verdict(v) { cmd('act', { pick: [v] }, sent([v])); },
  brew() { cmd('act', { heal: witch.heal || '', poison: witch.poison || '' }); },
  chat: sendChat
};
document.addEventListener('click', (e) => {
  if (e.target === dlg) return closeSheet();
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  down = false; unlockAudio();
  ACTIONS[b.dataset.a](b.dataset.v, b);
});
function sendChat() {
  const box = $('chatin'), text = box && box.value.trim();
  if (!text) return;
  box.value = '';
  cmd('chat', { text });
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  if (e.target.id === 'chatin') sendChat();
  else if (/^f_/.test(e.target.id) && e.target.type !== 'checkbox') enter(form.tab === 'create' ? 'create' : 'join');
});
document.addEventListener('change', (e) => {
  const { c, k } = e.target.dataset, yes = e.target.checked;
  if (c === 'fmod') form.mod = yes;
  if (c === 'set') cmd('set', { key: k, val: yes }, { guess(x) { x.set[k] = yes; } });
  if (c === 'voice') { voice = yes; lastHtml = ''; if (voice) speak(); else try { speechSynthesis.cancel(); } catch { /* bỏ qua */ } }
  if (c === 'sound') sound = yes;
});
document.addEventListener('toggle', (e) => { const d = e.target.dataset?.d; if (d) openD[d] = e.target.open; }, true);
dlg.addEventListener('close', () => { sheetFn = null; });
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!sess) return;
  wake(); revive(0, Date.now() - hiddenAt > 10000); sync();
});
addEventListener('online', () => { if (sess) { revive(0); sync(); } });
function copy() {
  const url = link();
  const old = () => {
    const a = document.createElement('textarea');
    a.value = url; a.style.cssText = 'position:fixed;opacity:0';
    document.body.append(a); a.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* bỏ qua */ }
    a.remove(); toast(ok ? 'Đã chép link mời.' : 'Mã phòng: ' + V.code);
  };
  try { navigator.clipboard.writeText(url).then(() => toast('Đã chép link mời.'), old); } catch { old(); }
}

/* ---------- Khởi động ---------- */
form.name = store('masoi_name') || '';
try { sess = JSON.parse(store('masoi') || 'null'); } catch { /* bỏ qua */ }
if (sess && (!sess.ch || configProblem() || (askedRoom && sess.room !== askedRoom))) sess = null; // mở link phòng khác
if (sess) { start(); sync(); } else home();
