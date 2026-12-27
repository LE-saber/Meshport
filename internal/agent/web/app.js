/* Meshport client UI — talks to the local agent API (/local/*).
 * Everything from peers or the server is rendered with textContent / h()
 * (pure DOM nodes), so untrusted text cannot inject markup.
 * All dropdowns use mpSelect() from ui.js. */
'use strict';

// ---------- formatting ----------
const fmtBytes = (n) => {
  if (!n && n !== 0) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)) + ' ' + u[i];
};
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const fmtDay = (ms) => {
  const d = new Date(ms), t = new Date();
  if (d.toDateString() === t.toDateString()) return mpText('今天');
  const y = new Date(t); y.setDate(t.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return mpText('昨天');
  return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate());
};
const fmtShort = (ms) => {
  const d = new Date(ms), t = new Date();
  return d.toDateString() === t.toDateString() ? fmtTime(ms) : (d.getMonth() + 1) + '/' + d.getDate();
};
const fmtAgo = (v) => {
  if (!v) return mpText('從未上線');
  const t = typeof v === 'number' ? v : Date.parse(v);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return mpText('剛剛');
  if (s < 3600) return Math.floor(s / 60) + mpText(' 分鐘前');
  if (s < 86400) return Math.floor(s / 3600) + mpText(' 小時前');
  return Math.floor(s / 86400) + mpText(' 天前');
};
const COLORS = ['#0E7C86', '#087D65', '#C2410C', '#6B53C8', '#1675E2', '#B8327A', '#55646F', '#A1620B'];
const colorFor = (s) => { let x = 0; for (const c of s || '') x = (x * 31 + c.charCodeAt(0)) >>> 0; return COLORS[x % COLORS.length]; };
const initials = (n) => { n = (n || '?').trim(); const w = n.split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : n.slice(0, 2)).toUpperCase(); };
const isImageFile = (name) => /\.(png|jpe?g|webp|gif)$/i.test(String(name || ''));

// Dynamic label helpers (never capture mpText at module load time!)
const modeLabel = (m) => ({
  auto: mpText('P2P 優先'),
  p2p: mpText('僅 P2P'),
  relay: mpText('僅中繼'),
}[m] || m);

const modeDesc = (m) => ({
  auto: mpText('先嘗試 P2P（可經 TURN），失敗時改由伺服器中繼。'),
  p2p: mpText('只用直接連線，不經 TURN 或伺服器；對方離線或無法直連時訊息會留在本機等待。'),
  relay: mpText('一律經伺服器中繼（端到端加密），對方離線時由伺服器暫存。'),
}[m] || '');

const statusLabel = (s) => ({
  pending: mpText('等待中'),
  sending: mpText('傳送中'),
  sent: mpText('已送出'),
  queued: mpText('伺服器暫存'),
  delivered: mpText('已送達'),
  read: mpText('已讀'),
  failed: mpText('失敗'),
  received: '',
  seen: '',
}[s] ?? s);

const pathTag = (p) => ({
  p2p: ['P2P', 'ok'],
  turn: ['TURN', 'turn'],
  relay: [mpText('中繼'), 'accent'],
}[p] || null);

const levelLabel = (l) => ({
  guest: mpText('訪客'),
  member: mpText('成員'),
  admin: mpText('管理員'),
}[l] || l || '—');

const grantStatusLabel = (s) => ({
  pending: mpText('審核中'),
  approved: mpText('已核准'),
  rejected: mpText('已拒絕'),
  expired: mpText('已過期'),
  revoked: mpText('已撤銷'),
}[s] || s || '—');

const frpPhaseLabel = (s) => ({
  running: mpText('執行中'),
  stopped: mpText('已停止'),
  offline: mpText('離線'),
  online: mpText('線上'),
  error: mpText('錯誤'),
  'wait start': mpText('等待啟動'),
  'start error': mpText('啟動失敗'),
  'check failed': mpText('檢查失敗'),
  closed: mpText('已關閉'),
}[s] || s || '—');

const LEVEL_RANK = { guest: 1, member: 2, admin: 3 };

// ---------- API & UI feedback ----------
async function api(method, path, body) {
  const opt = { method, headers: { 'X-Requested-With': 'meshport' }, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch(path, opt);
  let data = null;
  try { data = await r.json(); } catch (_) { /* empty */ }
  if (r.status === 401) { showUnauthorized(); throw new Error('unauthorized'); }
  if (!r.ok) throw new Error(mpText((data && data.error) || ('HTTP ' + r.status)));
  return data;
}
const dev = (method, path, body) => api(method, '/local/api/' + path, body);

function toast(msg, bad) {
  const box = $('#toasts');
  if (!box) return;
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: bad ? 'alert' : 'status' });
  const closeBtn = h('button', {
    type: 'button',
    class: 'toast-close',
    'aria-label': mpText('關閉'),
    onclick: () => t.remove(),
  }, icon('x', 14));
  t.append(h('span', { class: 'toast-msg' }, msg), closeBtn);
  box.append(t);
  const timer = setTimeout(() => t.remove(), bad ? 6000 : 3500);
  closeBtn.addEventListener('click', () => clearTimeout(timer));
}

async function guard(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    if (e.message !== 'unauthorized') toast(e.message, true);
    return null;
  }
}

function createDialog(cls, ariaLabel) {
  const opener = document.activeElement;
  const dlg = h('dialog', { class: 'mp-dialog' + (cls ? ' ' + cls : ''), 'aria-label': ariaLabel || '' });
  const cleanup = () => {
    dlg.replaceChildren();
    dlg.remove();
    if (opener && typeof opener.focus === 'function' && opener.isConnected) {
      try { opener.focus({ preventScroll: true }); } catch (_) { }
    }
  };
  dlg.addEventListener('close', cleanup, { once: true });
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (typeof closeActiveSelect === 'function') closeActiveSelect(false);
    dlg.close();
  });
  return dlg;
}

// ---------- state ----------
const S = {
  state: null,
  peers: new Map(),
  convs: {},
  msgs: new Map(),       // peer -> [Message]
  hasMore: new Map(),    // peer -> boolean
  loadingMore: new Set(),
  drafts: new Map(),     // peer -> draft text
  xfers: new Map(),      // id -> Transfer
  clearedXfers: new Set(),
  uploading: new Map(),  // tempId -> { name, count, peerName }
  frpc: null,
  view: 'chat',
  peer: null,            // open conversation
  search: '',
  chatSearchOpen: false,
  chatSearchQ: '',
  chatSearchResults: null,
  sharedFilesOpen: false,
  sharedFiles: null,
  unseenNewCount: 0,
};

let activeThreadMenu = null;
function closeThreadMenu() {
  if (activeThreadMenu) {
    activeThreadMenu.remove();
    activeThreadMenu = null;
    document.removeEventListener('pointerdown', onThreadMenuOutside, true);
  }
}
function onThreadMenuOutside(e) {
  if (activeThreadMenu && !activeThreadMenu.contains(e.target) && !e.target.closest?.('.thread-menu-btn')) {
    closeThreadMenu();
  }
}

window.mpBackHook = () => {
  if (activeThreadMenu) { closeThreadMenu(); return true; }
  if (S.view === 'chat' && S.peer) {
    if (S.sharedFilesOpen) { S.sharedFilesOpen = false; updateSharedFilesPanel(); return true; }
    if (S.chatSearchOpen) { closeChatSearch(); return true; }
    S.peer = null;
    if (chatEls?.root) chatEls.root.classList.remove('has-peer');
    renderConvList();
    return true;
  }
  return false;
};

function showUnauthorized() {
  $('#boot').hidden = true;
  $('#app').hidden = true;
  const s = $('#setup');
  s.hidden = false;
  s.replaceChildren(h('div', { class: 'setup-card' },
    h('h1', null, h('img', { src: 'icon.svg', alt: '' }), 'Meshport'),
    h('p', { class: 'muted' }, mpText('此頁面需要由 Meshport 應用程式開啟（本機存取權杖無效或已遺失）。請從系統匣或應用程式圖示重新開啟。'))));
}

function applyTheme() {
  const t = S.state && S.state.settings && S.state.settings.theme;
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  if (typeof appearance !== 'undefined' && typeof appearance.apply === 'function' && !appearance.isOpen?.()) {
    appearance.apply();
  }
}

// ---------- events ----------
let es = null;
function connectEvents() {
  if (es) es.close();
  es = new EventSource('/local/events');
  es.onmessage = (ev) => {
    let e; try { e = JSON.parse(ev.data); } catch (_) { return; }
    onEvent(e.type, e.data);
  };
  es.onerror = () => { /* EventSource reconnects by itself */ };
}

function onEvent(type, d) {
  switch (type) {
    case 'window-close':
      es?.close();
      closeKeyView();
      window.close();
      document.body.replaceChildren(h('div', { class: 'boot' }, mpText('連線已關閉')));
      return;
    case 'appearance': appearance.load(); return;
    case 'state': {
      const prev = S.state && S.state.status;
      S.state = d;
      applyTheme();
      if (d.status === 'setup' || d.status === 'pending' || (d.status === 'disabled' && !d.device.id)) { renderSetup(); return; }
      if ($('#app').hidden) { showApp(); return; }
      if (prev !== d.status && d.status === 'online') loadPeers();
      renderStatus();
      updateOfflineBanner();
      if (S.view === 'settings' || (S.view === 'devices' && prev !== d.status)) render();
      break;
    }
    case 'peers':
      setPeers(d);
      if (S.view === 'chat') { renderConvList(); renderThreadHead(); }
      else if (S.view === 'devices') render();
      break;
    case 'presence': {
      const p = S.peers.get(d.device_id);
      if (p) { p.online = d.online; p.last_seen_at = d.last_seen * 1000; if (!d.online) p.link = null; }
      if (S.view === 'chat') { renderConvList(); if (S.peer === d.device_id) renderThreadHead(); }
      else if (S.view === 'devices') render();
      break;
    }
    case 'link': {
      const p = S.peers.get(d.peer);
      if (p) p.link = d.link;
      if (S.view === 'chat' && S.peer === d.peer) renderThreadHead();
      break;
    }
    case 'message': upsertMsg(d); break;
    case 'message-deleted': removeMsgLocal(d.peer, d.id); break;
    case 'read': if (S.convs[d.peer]) S.convs[d.peer].unread = 0; renderConvList(); break;
    case 'transfer':
      S.clearedXfers.delete(d.id);
      S.xfers.set(d.id, d);
      onTransfer(d);
      break;
    case 'frpc':
      S.frpc = d;
      if (S.view === 'frp') { renderFRPCStatus(); loadMappings(); }
      break;
    case 'level': toast(mpText('裝置等級已變更為 ') + levelLabel(d.level)); break;
    case 'grant':
      toast(mpText('等級申請狀態：') + grantStatusLabel(d.status) + (mpLanguage() === 'en' ? ' (' : '（') + levelLabel(d.level) + (mpLanguage() === 'en' ? ')' : '）'));
      if (S.view === 'devices') render();
      break;
  }
}

function setPeers(list) {
  const prev = S.peers;
  S.peers = new Map();
  for (const p of list || []) {
    if (!p.link && prev.get(p.id)) p.link = prev.get(p.id).link;
    S.peers.set(p.id, p);
  }
}

const counted = new Set();
function upsertMsg(m) {
  const list = S.msgs.get(m.peer);
  let isNew = false;
  if (list) {
    const i = list.findIndex((x) => x.id === m.id);
    if (i >= 0) list[i] = m;
    else { list.push(m); isNew = true; }
  } else {
    isNew = true;
  }
  const c = S.convs[m.peer] || (S.convs[m.peer] = { peer: m.peer, unread: 0 });
  if (!c.last || c.last.ts <= m.ts || c.last.id === m.id) c.last = m;
  if (!m.out && m.status === 'received' && !counted.has(m.id)) {
    counted.add(m.id);
    if (S.view === 'chat' && S.peer === m.peer && document.visibilityState === 'visible') markRead(m.peer);
    else c.unread = (c.unread || 0) + 1;
  }
  updateUnread();
  if (S.view === 'chat') {
    renderConvList();
    if (S.peer === m.peer && !S.chatSearchOpen) {
      patchOrAppendMessage(m, isNew);
    }
  }
}

function removeMsgLocal(peer, id) {
  const list = S.msgs.get(peer);
  if (list) {
    const idx = list.findIndex((x) => x.id === id);
    if (idx >= 0) list.splice(idx, 1);
  }
  const c = S.convs[peer];
  if (c && c.last && c.last.id === id) {
    c.last = list && list.length ? list[list.length - 1] : null;
  }
  if (S.view === 'chat') {
    renderConvList();
    if (S.peer === peer && chatEls?.msgs) {
      const node = chatEls.msgs.querySelector('[data-mid="' + CSS.escape(id) + '"]');
      if (node) node.remove();
      if (!chatEls.msgs.querySelector('[data-mid]')) {
        chatEls.msgs.replaceChildren(h('div', { class: 'empty' }, mpText('還沒有訊息')));
      }
    }
  }
}

function onTransfer(t) {
  if (S.view === 'files') {
    patchTransferRow(t);
    updateFilesHeroStats();
  }
  if (S.view === 'chat' && S.peer === t.peer && chatEls?.msgs) {
    const bar = chatEls.msgs.querySelector('[data-xfer="' + CSS.escape(t.id) + '"]');
    if (bar && t.state === 'running') {
      const pct = t.size ? (100 * t.done / t.size) : 0;
      const fill = bar.querySelector('i');
      if (fill) fill.style.width = pct.toFixed(1) + '%';
      const lbl = bar.parentElement?.querySelector('.xfer-label');
      if (lbl) lbl.textContent = fmtBytes(t.done) + ' / ' + fmtBytes(t.size) + (t.rate_bps ? ' · ' + fmtBytes(t.rate_bps) + '/s' : '');
    } else if (t.msg_id) {
      const list = S.msgs.get(t.peer);
      const m = list && list.find((x) => x.id === t.msg_id);
      if (m) patchOrAppendMessage(m, false);
    }
  }
  if (t.state === 'failed') toast(mpText('檔案「') + t.name + mpText('」傳輸失敗：') + (t.error || ''), true);
}

function updateUnread() {
  let n = 0;
  for (const c of Object.values(S.convs)) n += c.unread || 0;
  const b = $('#unread');
  if (b) {
    b.hidden = n === 0;
    b.textContent = n > 99 ? '99+' : String(n);
  }
  document.title = n ? '(' + n + ') Meshport' : 'Meshport';
}

async function markRead(peer) {
  const c = S.convs[peer];
  if (c) c.unread = 0;
  updateUnread();
  try { await api('POST', '/local/read', { peer }); } catch (_) { /* ignore */ }
}

async function loadPeers(refresh) {
  const r = await guard(() => api(refresh ? 'POST' : 'GET', refresh ? '/local/peers/refresh' : '/local/peers'));
  if (!r) return;
  setPeers(r.items);
  S.convs = r.convs || {};
  updateUnread();
  if (S.view === 'chat') { renderConvList(); renderThreadHead(); }
  else if (S.view === 'devices') render();
}

// ---------- boot ----------
async function boot() {
  try {
    S.state = await api('GET', '/local/state');
  } catch (e) {
    if (e.message !== 'unauthorized') { $('#boot').hidden = true; toast(mpText('無法連線到本機服務：') + e.message, true); }
    return;
  }
  applyTheme();
  if (S.state.settings.language && S.state.settings.language !== mpLanguage()) {
    try { localStorage.setItem('meshport.language', S.state.settings.language); location.reload(); return; } catch (_) { }
  }
  mpApplyLanguage();
  await appearance.load();
  connectEvents();
  if (S.state.status === 'setup' || S.state.status === 'pending' || (S.state.status === 'disabled' && !S.state.device.id)) renderSetup();
  else showApp();
}

function showApp() {
  $('#boot').hidden = true;
  $('#setup').hidden = true;
  $('#app').hidden = false;
  for (const b of document.querySelectorAll('.navbtn')) b.onclick = () => go(b.dataset.view);
  const hash = location.hash.slice(1);
  go(['chat', 'files', 'frp', 'devices', 'settings'].includes(hash) ? hash : 'devices');
  loadPeers();
  api('GET', '/local/transfers').then((r) => {
    for (const t of r.items || []) S.xfers.set(t.id, t);
    if (S.view === 'files') render();
  }).catch(() => {});
  renderStatus();
}

function go(view) {
  closeKeyView();
  closeThreadMenu();
  if (typeof closeActiveSelect === 'function') closeActiveSelect(false);
  S.view = view;
  history.replaceState(null, '', '#' + view);
  for (const b of document.querySelectorAll('.navbtn')) b.classList.toggle('on', b.dataset.view === view);
  render();
}

function render() {
  const v = $('#view');
  const r = { chat: renderChat, files: renderFiles, frp: renderFRP, devices: renderDevices, settings: renderSettings }[S.view];
  const node = r();
  const banner = buildOfflineBanner();
  if (S.view !== 'chat' && banner) {
    const first = node.querySelector('.page-head');
    if (first && first.nextSibling) node.insertBefore(banner, first.nextSibling);
    else node.prepend(banner);
  }
  v.replaceChildren(node);
}

function buildOfflineBanner() {
  const st = S.state || {};
  if (st.status === 'online') return null;
  const [cls, label] = statusInfo();
  return h('div', { class: 'offline-banner', role: 'status' },
    h('i', { class: 'dot ' + cls }),
    h('span', { class: 'grow' }, label + (st.error ? ' · ' + st.error : '')),
    h('button', { type: 'button', class: 'btn sm', onclick: () => guard(() => api('POST', '/local/reconnect'), mpText('重新連線中')) }, mpText('重新連線')));
}

function updateOfflineBanner() {
  const v = $('#view');
  if (!v) return;
  const old = v.querySelector('.offline-banner');
  const next = buildOfflineBanner();
  if (S.view === 'chat') { if (old) old.remove(); return; }
  if (!next) { if (old) old.remove(); return; }
  if (old) old.replaceWith(next);
  else {
    const page = v.querySelector('.page');
    if (page) {
      const head = page.querySelector('.page-head');
      if (head && head.nextSibling) page.insertBefore(next, head.nextSibling);
      else page.prepend(next);
    }
  }
}

function statusInfo() {
  const st = S.state || {};
  return {
    online: ['ok', mpText('已連線')],
    connecting: ['warn', mpText('連線中…')],
    offline: ['bad', mpText('離線')],
    pending: ['warn', mpText('等待核准')],
    disabled: ['bad', mpText('已停用')],
    setup: ['', mpText('未設定')],
  }[st.status] || ['', st.status || ''];
}

function renderStatus() {
  const [cls, label] = statusInfo();
  const st = S.state || {};
  $('#statusPill').replaceChildren(
    h('div', { class: 'pill', title: st.error || '' }, h('i', { class: 'dot ' + cls }), label),
    h('div', { class: 'small muted', style: 'margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, (st.device && st.device.name) || ''),
    st.error ? h('div', { class: 'small err', style: 'margin-top:2px' }, st.error) : '',
  );
}

// ---------- setup ----------
function renderSetup() {
  closeKeyView();
  $('#boot').hidden = true;
  $('#app').hidden = true;
  const s = $('#setup');
  s.hidden = false;
  const st = S.state;
  if (st.status === 'pending') {
    s.replaceChildren(h('div', { class: 'setup-card' },
      h('h1', null, h('img', { src: 'icon.svg', alt: '' }), mpText('等待核准')),
      h('p', { class: 'muted' }, mpText('已向 '), h('b', null, st.server), mpText(' 送出註冊。管理員在控制台核准後，這台裝置會自動上線。')),
      h('dl', { class: 'kv' }, h('dt', null, mpText('裝置名稱')), h('dd', null, st.device.name), h('dt', null, mpText('裝置 ID')), h('dd', { class: 'mono' }, st.device.id)),
      h('button', { class: 'btn', type: 'button', onclick: openKeyView }, icon('key', 16), mpText('查看自己的密鑰')),
      h('div', { class: 'row' },
        h('div', { class: 'spinner', style: 'width:18px;height:18px;border-width:2px' }),
        h('span', { class: 'muted grow' }, mpText('每 15 秒自動檢查')),
        h('button', { class: 'btn', type: 'button', onclick: () => guard(() => api('POST', '/local/reconnect')) }, mpText('立即檢查')),
        h('button', { class: 'btn danger', type: 'button', onclick: resetDevice }, mpText('取消並重設')))));
    return;
  }
  let method = 'enroll';
  const f = {
    server: h('input', { class: 'input', placeholder: 'mesh.example.com', value: st.server || '', autocomplete: 'url' }),
    name: h('input', { class: 'input', placeholder: mpText('例如：辦公室筆電'), value: st.device.name || defaultName() }),
    enroll: h('input', { class: 'input mono', placeholder: 'mpjoin1.… / mpe_…', autocomplete: 'off' }),
    user: h('input', { class: 'input', autocomplete: 'username' }),
    pass: h('input', { class: 'input', type: 'password', autocomplete: 'current-password' }),
    totp: h('input', { class: 'input', inputmode: 'numeric', placeholder: mpText('若有啟用') }),
  };
  const err = h('div', { class: 'err small', role: 'status' }, st.status === 'disabled' ? (st.error || '') : '');
  const enrollBox = h('div', { class: 'grid' },
    h('label', { class: 'field' }, h('span', null, mpText('註冊碼')), f.enroll,
      h('span', { class: 'small muted' }, mpText('由管理員在「裝置管理 → 註冊新裝置」產生。'))),
    MeshportEnrollment.bind(f, err));
  const recoveryPassword = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const recoveryField = h('label', { class: 'field', hidden: true }, h('span', null, mpText('密鑰密碼')), recoveryPassword);
  const restoring = () => method === 'enroll' && f.enroll.value.trim().startsWith('mprestore1.');
  function updateMethod() {
    const restore = restoring();
    recoveryField.hidden = !restore;
    f.server.closest('label').hidden = f.name.closest('label').hidden = restore;
    if (!restore) recoveryPassword.value = '';
    submit.textContent = restore ? mpText('復原原裝置') : mpText('註冊這台裝置');
  }
  f.enroll.addEventListener('input', updateMethod);
  const userBox = h('div', { hidden: true, class: 'grid' },
    h('label', { class: 'field' }, h('span', null, mpText('帳號')), f.user),
    h('label', { class: 'field' }, h('span', null, mpText('密碼')), f.pass),
    h('label', { class: 'field' }, h('span', null, mpText('MFA 驗證碼')), f.totp),
    h('span', { class: 'small muted' }, mpText('需伺服器開放自助註冊；可能需要管理員核准。')));
  const seg = h('div', { class: 'seg' },
    h('button', { class: 'on', type: 'button', onclick: (e) => pick(e, 'enroll') }, mpText('註冊碼')),
    h('button', { type: 'button', onclick: (e) => pick(e, 'user') }, mpText('帳號密碼')));
  function pick(e, m) {
    method = m;
    for (const b of seg.children) b.classList.toggle('on', b === e.currentTarget);
    enrollBox.hidden = m !== 'enroll';
    userBox.hidden = m !== 'user';
    updateMethod();
  }
  const submit = h('button', { class: 'btn primary', type: 'submit' }, mpText('註冊這台裝置'));
  const form = h('form', {
    class: 'setup-card',
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      err.className = 'err small';
      submit.disabled = true;
      submit.textContent = restoring() ? '…' : mpText('註冊中…');
      const body = { server: f.server.value, name: f.name.value };
      if (method === 'enroll') body.enroll_token = f.enroll.value.trim();
      else Object.assign(body, { username: f.user.value, password: f.pass.value, totp: f.totp.value });
      try {
        if (restoring()) S.state = await api('POST', '/local/keys/restore', { code: body.enroll_token, password: recoveryPassword.value });
        else S.state = await api('POST', '/local/setup', body);
        if (S.state.status === 'pending') renderSetup(); else showApp();
      } catch (ex) {
        err.textContent = ex.message === 'invalid recovery code or password' ? mpText('復原碼或密碼不正確') : ex.message;
      } finally {
        recoveryPassword.value = '';
        submit.disabled = false;
        updateMethod();
      }
    },
  },
  h('h1', null, h('img', { src: 'icon.svg', alt: '' }), mpText('連線到 Meshport')),
  h('div', { class: 'row' }, mpLanguagePicker(), appearanceButton()),
  h('p', { class: 'muted', style: 'margin:0' }, mpText('這台裝置會自動建立安全連線，使用註冊碼或二維碼即可加入。')),
  h('label', { class: 'field' }, h('span', null, mpText('伺服器位址')), f.server),
  h('label', { class: 'field' }, h('span', null, mpText('裝置名稱')), f.name),
  seg, enrollBox, userBox, recoveryField, err, submit,
  h('span', { class: 'muted small' }, mpText('換機時先結束舊用戶端，在此掃描或貼上管理頁的復原碼。')),
  updateControls());
  s.replaceChildren(form);
}

function defaultName() {
  const p = (S.state && S.state.platform) || '';
  return { windows: mpText('Windows 電腦'), linux: mpText('Linux 電腦'), android: mpText('Android 手機') }[p] || '';
}

async function resetDevice() {
  if (!confirm(mpText('確定要重設？這會刪除本機的身分金鑰與所有聊天紀錄，之後需要重新註冊。'))) return;
  S.state = await guard(() => api('POST', '/local/reset'));
  S.msgs.clear(); S.hasMore.clear(); S.drafts.clear(); S.convs = {}; S.peers.clear(); S.peer = null;
  if (S.state) renderSetup();
}

// ---------- chat ----------
let chatEls = null;
function renderChat() {
  const search = h('input', {
    type: 'search',
    class: 'input',
    placeholder: mpText('搜尋裝置'),
    'aria-label': mpText('搜尋裝置'),
    value: S.search,
    oninput: (e) => { S.search = e.target.value; renderConvList(); },
  });
  const list = h('div', { class: 'conv-list' });
  const thread = h('section', { class: 'thread' });
  const root = h('div', { class: 'chat' + (S.peer ? ' has-peer' : '') },
    h('aside', { class: 'convs' },
      h('div', { class: 'convs-head' },
        h('h1', null, mpText('訊息')),
        h('button', { type: 'button', class: 'icon-btn', title: mpText('重新整理'), 'aria-label': mpText('重新整理'), onclick: () => loadPeers(true) }, icon('refresh', 18))),
      h('div', { class: 'convs-search' }, h('div', { class: 'search-wrap' }, icon('search', 16), search)),
      list),
    thread);
  chatEls = { root, list, thread };
  renderConvList();
  renderThread();
  return root;
}

function sortedPeers() {
  const q = S.search.trim().toLowerCase();
  const arr = [...S.peers.values()].filter((p) => !q || (p.name + ' ' + p.did + ' ' + (p.user || '')).toLowerCase().includes(q));
  arr.sort((a, b) => {
    const la = S.convs[a.id] && S.convs[a.id].last, lb = S.convs[b.id] && S.convs[b.id].last;
    if (la || lb) return (lb ? lb.ts : 0) - (la ? la.ts : 0);
    if (a.online !== b.online) return a.online ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return arr;
}

function avatar(p, size) {
  const a = h('div', { class: 'avatar', style: 'background:' + colorFor(p.id) + (size ? ';width:' + size + 'px;height:' + size + 'px' : '') }, initials(p.name));
  a.append(h('i', { class: 'dot ' + (p.online ? 'ok' : '') }));
  return a;
}

function lastPreview(m) {
  if (!m) return '';
  if (m.recalled) return (m.out ? mpText('你：') : '') + mpText('訊息已收回');
  const pre = m.out ? mpText('你：') : '';
  return pre + (m.kind === 'file' ? mpText('檔案：') + (m.file ? m.file.name : mpText('檔案')) : m.text);
}

function renderConvList() {
  if (!chatEls) return;
  const items = sortedPeers();
  if (!items.length) {
    chatEls.list.replaceChildren(h('div', { class: 'empty' }, S.state.status === 'online' ? mpText('沒有可見的裝置。管理員可以在控制台調整可見範圍或群組。') : mpText('尚未連線到伺服器')));
    return;
  }
  chatEls.list.replaceChildren(...items.map((p) => {
    const c = S.convs[p.id] || {};
    return h('div', { class: 'conv' + (S.peer === p.id ? ' on' : ''), onclick: () => openPeer(p.id) },
      avatar(p),
      h('div', { class: 'conv-main' },
        h('div', { class: 'conv-top' },
          h('span', { class: 'conv-name' }, p.name),
          c.last ? h('span', { class: 'conv-time' }, fmtShort(c.last.ts)) : null),
        h('div', { class: 'conv-last' },
          h('span', { class: 'grow' }, c.last ? lastPreview(c.last) : (p.online ? mpText('線上') : fmtAgo(p.last_seen_at))),
          c.unread ? h('b', { class: 'badge' }, c.unread > 99 ? '99+' : c.unread) : null)));
  }));
}

async function openPeer(id) {
  closeThreadMenu();
  S.peer = id;
  S.chatSearchOpen = false;
  S.chatSearchQ = '';
  S.chatSearchResults = null;
  S.sharedFilesOpen = false;
  S.sharedFiles = null;
  S.unseenNewCount = 0;
  if (chatEls) chatEls.root.classList.add('has-peer');
  renderConvList();
  renderThread();
  if (!S.msgs.has(id)) {
    const r = await guard(() => api('GET', '/local/messages?peer=' + encodeURIComponent(id) + '&limit=100'));
    if (r) {
      S.msgs.set(id, r.items || []);
      S.hasMore.set(id, !!r.has_more);
      if (S.peer === id && !S.chatSearchOpen) rebuildMessageList(true);
    }
  }
  markRead(id);
  const p = S.peers.get(id);
  const mode = peerMode(id);
  if (p && p.online && mode !== 'relay' && (!p.link || p.link.state !== 'up')) {
    api('POST', '/local/peers/' + encodeURIComponent(id) + '/connect').catch(() => {});
  }
}

async function loadOlderMessages(peer) {
  if (!peer || !S.hasMore.get(peer) || S.loadingMore.has(peer)) return;
  const list = S.msgs.get(peer) || [];
  if (!list.length) return;
  const oldestTs = list[0].ts;
  S.loadingMore.add(peer);
  const box = chatEls?.msgs;
  const prevHeight = box ? box.scrollHeight : 0;
  try {
    const r = await api('GET', '/local/messages?peer=' + encodeURIComponent(peer) + '&before=' + encodeURIComponent(oldestTs) + '&limit=100');
    const existingIds = new Set(list.map((x) => x.id));
    const older = (r.items || []).filter((x) => !existingIds.has(x.id));
    if (older.length) {
      S.msgs.set(peer, [...older, ...list]);
    }
    S.hasMore.set(peer, !!r.has_more);
    if (S.peer === peer && !S.chatSearchOpen && box) {
      rebuildMessageList(false);
      box.scrollTop = box.scrollHeight - prevHeight;
    }
  } catch (e) {
    toast(e.message, true);
  } finally {
    S.loadingMore.delete(peer);
  }
}

function peerMode(id) {
  const s = S.state.settings;
  return (s.peer_modes && s.peer_modes[id]) || s.mode || 'auto';
}

function linkText(p) {
  if (!p.online) return [h('span', null, mpText('離線 · ') + fmtAgo(p.last_seen_at))];
  const out = [h('i', { class: 'dot ok' }), h('span', null, mpText('線上'))];
  const l = p.link;
  const mode = peerMode(p.id);
  if (mode === 'relay') out.push(h('span', { class: 'tag accent' }, mpText('伺服器中繼')));
  else if (l && l.state === 'up') {
    out.push(h('span', { class: 'tag ' + (l.path === 'turn' ? 'turn' : 'ok') }, l.path === 'turn' ? mpText('TURN 中繼') : mpText('P2P 直連')));
    if (l.via) out.push(h('span', { class: 'hide-sm' }, l.via));
    if (l.lat_ms != null) out.push(h('span', { class: 'tabular' }, l.lat_ms + ' ms'));
  } else if (l && l.state === 'nego') out.push(h('span', { class: 'tag warn' }, mpText('協商中…')));
  else out.push(h('span', { class: 'tag' }, mode === 'p2p' ? mpText('尚未直連') : mpText('待連線（必要時走中繼）')));
  return out;
}

function renderThread() {
  if (!chatEls) return;
  const t = chatEls.thread;
  const p = S.peer && S.peers.get(S.peer);
  if (!p) {
    t.replaceChildren(h('div', { class: 'empty', style: 'margin:auto' }, mpText('選擇左側的裝置開始傳訊。訊息與檔案皆為端到端加密。')));
    return;
  }
  const head = h('header', { class: 'thread-head' });
  const note = h('details', { class: 'mode-note', open: window.innerWidth > 760 });
  const searchBar = h('div', { class: 'chat-search-bar', hidden: !S.chatSearchOpen });
  const sharedPanel = h('div', { class: 'shared-files-panel', hidden: !S.sharedFilesOpen });
  const msgs = h('div', { class: 'msgs' });
  const fab = h('button', {
    type: 'button',
    class: 'scroll-bottom-fab',
    hidden: true,
    onclick: () => {
      msgs.scrollTop = msgs.scrollHeight;
      S.unseenNewCount = 0;
      fab.hidden = true;
    },
  }, '↓ ' + mpText('新訊息'));
  const msgsWrap = h('div', { class: 'msgs-wrap' }, msgs, fab);

  let sending = false;
  const ta = h('textarea', {
    class: 'input',
    rows: 1,
    placeholder: mpText('輸入訊息，Enter 傳送，Shift+Enter 換行'),
    value: S.drafts.get(p.id) || '',
  });
  const sendBtn = h('button', { type: 'button', class: 'btn primary', title: mpText('傳送'), 'aria-label': mpText('傳送') }, icon('send', 18));
  const fileIn = h('input', {
    type: 'file', multiple: true, hidden: true,
    onchange: (e) => { uploadFiles(p.id, e.target.files, false); e.target.value = ''; },
  });
  const folderIn = h('input', {
    type: 'file', multiple: true, hidden: true, webkitdirectory: '',
    onchange: (e) => { uploadFiles(p.id, e.target.files, true); e.target.value = ''; },
  });

  function autosize() {
    ta.style.height = 'auto';
    const next = Math.min(160, ta.scrollHeight);
    ta.style.height = next + 'px';
    ta.style.overflowY = ta.scrollHeight > 160 ? 'auto' : 'hidden';
  }
  const send = async () => {
    if (sending) return;
    const text = ta.value.trim();
    if (!text) return;
    sending = true;
    sendBtn.disabled = true;
    ta.value = '';
    S.drafts.delete(p.id);
    autosize();
    const m = await guard(() => api('POST', '/local/messages', { peer: p.id, text, mode: peerMode(p.id) }));
    sending = false;
    sendBtn.disabled = false;
    if (m) {
      upsertMsg(m);
      if (chatEls?.msgs === msgs) {
        msgs.scrollTop = msgs.scrollHeight;
        S.unseenNewCount = 0;
        fab.hidden = true;
      }
    } else {
      // Never overwrite newly typed text on failure!
      if (!ta.value.trim()) {
        ta.value = text;
        S.drafts.set(p.id, text);
        autosize();
      } else {
        S.drafts.set(p.id, ta.value);
      }
    }
  };
  sendBtn.onclick = send;
  ta.addEventListener('input', () => {
    S.drafts.set(p.id, ta.value);
    autosize();
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  ta.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.files;
    if (items && items.length) {
      e.preventDefault();
      uploadFiles(p.id, items, false);
    }
  });

  const composer = h('div', { class: 'composer' },
    h('button', { type: 'button', class: 'icon-btn', title: mpText('傳送檔案'), 'aria-label': mpText('傳送檔案'), onclick: () => fileIn.click() }, icon('clip', 19)),
    h('button', { type: 'button', class: 'icon-btn hide-sm', title: mpText('傳送資料夾'), 'aria-label': mpText('傳送資料夾'), onclick: () => folderIn.click() }, icon('folder', 19)),
    fileIn, folderIn, ta, sendBtn);

  t.replaceChildren(head, note, searchBar, sharedPanel, msgsWrap, composer);

  // Scroll listeners: auto-load older messages & hide FAB near bottom
  msgs.addEventListener('scroll', () => {
    if (msgs.scrollTop < 48 && S.hasMore.get(p.id) && !S.chatSearchOpen) {
      loadOlderMessages(p.id);
    }
    const nearBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 100;
    if (nearBottom) {
      S.unseenNewCount = 0;
      fab.hidden = true;
    }
  });

  // Drag depth counter to eliminate border flicker over child elements
  let dragDepth = 0;
  t.ondragenter = (e) => {
    e.preventDefault();
    dragDepth++;
    t.classList.add('drop');
  };
  t.ondragover = (e) => { e.preventDefault(); };
  t.ondragleave = () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) t.classList.remove('drop');
  };
  t.ondrop = (e) => {
    e.preventDefault();
    dragDepth = 0;
    t.classList.remove('drop');
    if (e.dataTransfer.files.length) uploadFiles(p.id, e.dataTransfer.files, false);
  };

  chatEls.head = head;
  chatEls.note = note;
  chatEls.searchBar = searchBar;
  chatEls.sharedPanel = sharedPanel;
  chatEls.msgs = msgs;
  chatEls.fab = fab;

  renderThreadHead();
  updateChatSearchBar();
  updateSharedFilesPanel();
  rebuildMessageList(true);
  setTimeout(() => { autosize(); if (window.innerWidth > 760) ta.focus(); }, 0);
}

function renderThreadHead() {
  if (!chatEls || !chatEls.head) return;
  const p = S.peer && S.peers.get(S.peer);
  if (!p) return;
  const mode = peerMode(p.id);
  const modeSelect = mpSelect({
    compact: true,
    label: mpText('傳送模式'),
    value: (S.state.settings.peer_modes && S.state.settings.peer_modes[p.id]) || 'default',
    options: [
      { value: 'default', label: mpText('預設（') + modeLabel(S.state.settings.mode || 'auto') + (mpLanguage() === 'en' ? ')' : '）'), desc: modeDesc(S.state.settings.mode || 'auto') },
      ...['auto', 'p2p', 'relay'].map((m) => ({ value: m, label: modeLabel(m), desc: modeDesc(m) })),
    ],
    onChange: async (v) => {
      const pm = {}; pm[p.id] = v === 'default' ? '' : v;
      const r = await guard(() => api('PATCH', '/local/settings', { peer_modes: pm }));
      if (r) { S.state.settings = r; renderThreadHead(); }
    },
  });

  const menuBtn = h('button', {
    type: 'button',
    class: 'icon-btn thread-menu-btn',
    title: mpText('更多操作'),
    'aria-label': mpText('更多操作'),
    onclick: (e) => {
      e.stopPropagation();
      if (activeThreadMenu) { closeThreadMenu(); return; }
      openThreadMenu(menuBtn, p);
    },
  }, icon('more', 20));

  chatEls.head.replaceChildren(
    h('button', {
      type: 'button', class: 'icon-btn show-sm', 'aria-label': mpText('返回'),
      onclick: () => { S.peer = null; chatEls.root.classList.remove('has-peer'); renderConvList(); },
    }, icon('back', 20)),
    avatar(p),
    h('div', { class: 'thread-title' }, h('b', null, p.name), h('div', { class: 'thread-sub' }, linkText(p))),
    modeSelect,
    menuBtn);
  chatEls.note.replaceChildren(h('summary', null, modeLabel(mode)), h('div', null, modeDesc(mode)));
}

function openThreadMenu(anchor, p) {
  closeThreadMenu();
  const mode = peerMode(p.id);
  const connected = p.link && p.link.state === 'up';
  const menu = h('div', { class: 'thread-menu-portal', role: 'menu' },
    p.online && mode !== 'relay' && !connected
      ? h('button', { type: 'button', class: 'thread-menu-item', role: 'menuitem', onclick: () => {
          closeThreadMenu();
          guard(() => api('POST', '/local/peers/' + encodeURIComponent(p.id) + '/connect'), mpText('正在建立直連…'));
        } }, icon('link', 17), mpText('建立直連'))
      : null,
    connected
      ? h('button', { type: 'button', class: 'thread-menu-item', role: 'menuitem', onclick: () => {
          closeThreadMenu();
          guard(() => api('POST', '/local/peers/' + encodeURIComponent(p.id) + '/disconnect'), mpText('已中斷直連'));
        } }, icon('unlink', 17), mpText('中斷 P2P'))
      : null,
    h('button', { type: 'button', class: 'thread-menu-item', role: 'menuitem', onclick: () => {
      closeThreadMenu();
      S.chatSearchOpen = !S.chatSearchOpen;
      if (!S.chatSearchOpen) { S.chatSearchQ = ''; S.chatSearchResults = null; rebuildMessageList(true); }
      updateChatSearchBar();
    } }, icon('search', 17), mpText('搜尋訊息')),
    h('button', { type: 'button', class: 'thread-menu-item', role: 'menuitem', onclick: async () => {
      closeThreadMenu();
      S.sharedFilesOpen = !S.sharedFilesOpen;
      updateSharedFilesPanel();
      if (S.sharedFilesOpen) {
        const r = await guard(() => api('GET', '/local/messages?peer=' + encodeURIComponent(p.id) + '&kind=file&limit=100'));
        if (r && S.peer === p.id) { S.sharedFiles = r.items || []; updateSharedFilesPanel(); }
      }
    } }, icon('folder', 17), mpText('共享檔案')),
    h('button', { type: 'button', class: 'thread-menu-item danger', role: 'menuitem', onclick: async () => {
      closeThreadMenu();
      if (!confirm(mpText('確定清除此對話的所有本機訊息紀錄？'))) return;
      const r = await guard(() => api('DELETE', '/local/messages?peer=' + encodeURIComponent(p.id)), mpText('已清除對話'));
      if (r) {
        S.msgs.set(p.id, []);
        S.hasMore.set(p.id, false);
        if (S.convs[p.id]) S.convs[p.id].last = null;
        renderConvList();
        rebuildMessageList(true);
      }
    } }, icon('trash', 17), mpText('清除對話')));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth || 200;
  let left = r.right - mw;
  if (left < 12) left = 12;
  if (left + mw > window.innerWidth - 12) left = window.innerWidth - 12 - mw;
  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(r.bottom + 6) + 'px';
  activeThreadMenu = menu;
  document.addEventListener('pointerdown', onThreadMenuOutside, true);
}

function closeChatSearch() {
  S.chatSearchOpen = false;
  S.chatSearchQ = '';
  S.chatSearchResults = null;
  updateChatSearchBar();
  rebuildMessageList(true);
}

function updateChatSearchBar() {
  if (!chatEls?.searchBar) return;
  const bar = chatEls.searchBar;
  bar.hidden = !S.chatSearchOpen;
  if (!S.chatSearchOpen) { bar.replaceChildren(); return; }
  let timer = null;
  const input = h('input', {
    type: 'search',
    class: 'input',
    placeholder: mpText('搜尋對話內容…'),
    'aria-label': mpText('搜尋對話內容…'),
    value: S.chatSearchQ,
    oninput: () => {
      S.chatSearchQ = input.value;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = S.chatSearchQ.trim();
        if (!q) { S.chatSearchResults = null; rebuildMessageList(true); return; }
        const r = await guard(() => api('GET', '/local/messages?peer=' + encodeURIComponent(S.peer) + '&q=' + encodeURIComponent(q) + '&limit=100'));
        if (r && S.chatSearchOpen) { S.chatSearchResults = r.items || []; rebuildMessageList(true); }
      }, 220);
    },
  });
  bar.replaceChildren(
    h('div', { class: 'search-wrap grow' }, icon('search', 16), input),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': mpText('關閉'), onclick: closeChatSearch }, icon('x', 18)));
  setTimeout(() => input.focus(), 0);
}

function updateSharedFilesPanel() {
  if (!chatEls?.sharedPanel) return;
  const panel = chatEls.sharedPanel;
  panel.hidden = !S.sharedFilesOpen;
  if (!S.sharedFilesOpen) { panel.replaceChildren(); return; }
  const head = h('div', { class: 'row' },
    h('b', { class: 'grow small' }, mpText('共享檔案')),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': mpText('關閉'), onclick: () => { S.sharedFilesOpen = false; updateSharedFilesPanel(); } }, icon('x', 16)));
  if (!S.sharedFiles) {
    panel.replaceChildren(head, h('div', { class: 'small muted' }, mpText('載入中…')));
    return;
  }
  if (!S.sharedFiles.length) {
    panel.replaceChildren(head, h('div', { class: 'small muted' }, mpText('尚無共享檔案')));
    return;
  }
  panel.replaceChildren(head, ...S.sharedFiles.map((m) => {
    const f = m.file || {};
    return h('div', { class: 'shared-file-item' },
      icon('file', 18),
      h('div', { class: 'grow', style: 'min-width:0' },
        h('div', { class: 'small', style: 'font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, f.name || mpText('檔案')),
        h('div', { class: 'small muted' }, fmtBytes(f.size) + ' · ' + fmtShort(m.ts))),
      m.local
        ? h('a', { class: 'btn sm', href: '/local/files/' + encodeURIComponent(m.id) + '/download' }, mpText('下載'))
        : null);
  }));
}

function rebuildMessageList(scrollToBottom) {
  if (!chatEls?.msgs) return;
  const box = chatEls.msgs;
  const list = S.chatSearchOpen && S.chatSearchResults !== null ? S.chatSearchResults : (S.msgs.get(S.peer) || []);
  const kids = [];
  if (!S.chatSearchOpen && S.hasMore.get(S.peer)) {
    kids.push(h('div', { class: 'load-more-row' },
      h('button', { type: 'button', class: 'btn sm', onclick: () => loadOlderMessages(S.peer) }, mpText('載入更早的訊息'))));
  }
  let lastDay = '';
  for (const m of list) {
    const d = fmtDay(m.ts);
    if (d !== lastDay) { kids.push(h('div', { class: 'day', 'data-day': d }, d)); lastDay = d; }
    kids.push(msgEl(m));
  }
  if (!list.length) {
    kids.push(h('div', { class: 'empty' }, S.chatSearchOpen ? mpText('找不到符合的訊息') : mpText('還沒有訊息')));
  }
  box.replaceChildren(...kids);
  if (scrollToBottom) {
    box.scrollTop = box.scrollHeight;
    S.unseenNewCount = 0;
    if (chatEls.fab) chatEls.fab.hidden = true;
  }
}

// Keyed incremental DOM patching — preserves scroll position and text selection!
function patchOrAppendMessage(m, isNew) {
  if (!chatEls?.msgs) return;
  const box = chatEls.msgs;
  const emptyEl = box.querySelector('.empty');
  const existing = box.querySelector('[data-mid="' + CSS.escape(m.id) + '"]');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 100;

  if (existing) {
    const next = msgEl(m);
    existing.replaceWith(next);
    return;
  }
  if (emptyEl) emptyEl.remove();
  const d = fmtDay(m.ts);
  const days = box.querySelectorAll('.day');
  const lastDay = days.length ? days[days.length - 1].dataset.day : '';
  if (d !== lastDay) box.append(h('div', { class: 'day', 'data-day': d }, d));
  box.append(msgEl(m));

  if (m.out || nearBottom) {
    box.scrollTop = box.scrollHeight;
    S.unseenNewCount = 0;
    if (chatEls.fab) chatEls.fab.hidden = true;
  } else if (isNew && chatEls.fab) {
    S.unseenNewCount++;
    chatEls.fab.textContent = '↓ ' + mpText('新訊息') + ' (' + S.unseenNewCount + ')';
    chatEls.fab.hidden = false;
  }
}

function msgEl(m) {
  const recalled = !!m.recalled;
  const body = recalled
    ? h('div', { class: 'bubble' }, mpText('訊息已收回'))
    : (m.kind === 'file' ? fileCard(m) : h('div', { class: 'bubble' }, linkify(m.text || '')));

  const actions = [];
  if (!recalled && m.kind !== 'file' && m.text) {
    actions.push(h('button', {
      type: 'button', title: mpText('複製'), 'aria-label': mpText('複製'),
      onclick: (e) => { e.stopPropagation(); copyText(m.text, mpText('已複製')); },
    }, icon('copy', 15)));
  }
  if (!recalled && m.out) {
    actions.push(h('button', {
      type: 'button', title: mpText('收回'), 'aria-label': mpText('收回'),
      onclick: async (e) => {
        e.stopPropagation();
        if (!confirm(mpText('確定要收回這則訊息？'))) return;
        await guard(() => api('POST', '/local/messages/' + encodeURIComponent(m.id) + '/recall'), mpText('已收回'));
      },
    }, icon('recall', 15)));
  }
  actions.push(h('button', {
    type: 'button', class: 'danger', title: mpText('刪除'), 'aria-label': mpText('刪除'),
    onclick: async (e) => {
      e.stopPropagation();
      if (!confirm(mpText('從本機刪除此訊息？'))) return;
      const r = await guard(() => api('DELETE', '/local/messages/' + encodeURIComponent(m.id)));
      if (r) removeMsgLocal(m.peer, m.id);
    },
  }, icon('trash', 15)));

  const meta = h('div', { class: 'meta' }, fmtTime(m.ts));
  const pt = !recalled && m.path ? pathTag(m.path) : null;
  if (pt) meta.append(h('span', { class: 'tag ' + pt[1] }, pt[0]));
  if (m.out && !recalled) {
    if (m.status === 'failed' || m.status === 'pending') {
      meta.append(h('span', {
        class: 'err', title: m.error || '',
        onclick: () => guard(() => api('POST', '/local/messages/' + encodeURIComponent(m.id) + '/retry')),
      }, (m.status === 'failed' ? mpText('失敗') : mpText('等待中')) + (m.error ? '：' + m.error : '') + mpText(' · 重試')));
    } else meta.append(h('span', null, statusLabel(m.status)));
  }
  const el = h('div', {
    class: 'msg ' + (m.out ? 'out' : 'in') + (recalled ? ' recalled' : ''),
    'data-mid': m.id,
  },
  h('div', { class: 'msg-row' }, body, h('div', { class: 'msg-actions' }, actions)),
  meta);
  return el;
}

function linkify(text) {
  const out = [];
  const re = /https?:\/\/[^\s<>"']+/g;
  let last = 0, mt;
  while ((mt = re.exec(text))) {
    if (mt.index > last) out.push(text.slice(last, mt.index));
    out.push(h('a', { href: mt[0], target: '_blank', rel: 'noopener noreferrer' }, mt[0]));
    last = mt.index + mt[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function openImageLightbox(url, name) {
  const dlg = h('dialog', { class: 'image-preview-dialog', 'aria-label': name || mpText('圖片預覽') });
  dlg.addEventListener('close', () => dlg.remove(), { once: true });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.append(h('div', { class: 'image-preview-wrap' },
    h('img', { src: url, alt: name || '' }),
    h('div', { class: 'row' },
      h('a', { class: 'btn primary sm', href: url.replace('?inline=1', ''), download: name || '' }, icon('download', 15), mpText('下載')),
      h('button', { type: 'button', class: 'btn sm', onclick: () => dlg.close() }, mpText('關閉')))));
  document.body.append(dlg);
  dlg.showModal();
}

function fileCard(m) {
  const f = m.file || {};
  const t = m.xfer && S.xfers.get(m.xfer);
  const kids = [];
  if (m.local && isImageFile(f.name) && !(t && (t.state === 'running' || t.state === 'queued'))) {
    const inlineUrl = '/local/files/' + encodeURIComponent(m.id) + '/download?inline=1';
    kids.push(h('img', {
      class: 'msg-image', src: inlineUrl, alt: f.name || '', loading: 'lazy',
      onclick: () => openImageLightbox(inlineUrl, f.name),
    }));
  }
  kids.push(h('div', { class: 'fn', title: f.name }, f.name || mpText('檔案')));
  if (t && (t.state === 'running' || t.state === 'queued')) {
    const pct = t.size ? (100 * t.done / t.size) : 0;
    kids.push(h('div', { class: 'small xfer-label tabular' }, fmtBytes(t.done) + ' / ' + fmtBytes(t.size) + (t.rate_bps ? ' · ' + fmtBytes(t.rate_bps) + '/s' : '')));
    kids.push(h('div', { class: 'progress', 'data-xfer': t.id }, h('i', { style: 'width:' + pct.toFixed(1) + '%' })));
    kids.push(h('div', { class: 'file-actions' }, h('button', { type: 'button', onclick: () => guard(() => api('POST', '/local/transfers/' + encodeURIComponent(t.id) + '/cancel')) }, mpText('取消'))));
  } else {
    kids.push(h('div', { class: 'small tabular' }, fmtBytes(f.size) + (t && t.state === 'failed' ? mpText(' · 失敗：') + (t.error || '') : '')));
    if (m.local) {
      const acts = [h('a', { href: '/local/files/' + encodeURIComponent(m.id) + '/download' }, m.out ? mpText('下載副本') : mpText('儲存'))];
      if (hasCap('open')) {
        acts.push(h('button', { type: 'button', onclick: () => guard(() => api('POST', '/local/files/' + encodeURIComponent(m.id) + '/open')) }, mpText('開啟')));
        if (S.state.platform !== 'android') acts.push(h('button', { type: 'button', onclick: () => guard(() => api('POST', '/local/files/' + encodeURIComponent(m.id) + '/open?folder=1')) }, mpText('顯示於資料夾')));
      }
      kids.push(h('div', { class: 'file-actions' }, acts));
    }
  }
  return h('div', { class: 'bubble' }, h('div', { class: 'filecard' }, h('div', { class: 'fi' }, icon('file', 19)), h('div', { class: 'grow' }, kids)));
}

const hasCap = (c) => (S.state.caps || []).includes(c);

async function uploadFiles(peer, files, asFolder) {
  if (!files || !files.length) return;
  const list = [...files];
  const pObj = S.peers.get(peer);
  const firstName = asFolder
    ? ((list[0].webkitRelativePath || '').split('/')[0] || list[0].name)
    : list[0].name;
  const tempId = 'up-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  S.uploading.set(tempId, { name: firstName, count: list.length, peerName: pObj ? pObj.name : peer });
  if (S.view === 'files') updateUploadBar();
  toast(mpText('正在傳送：') + firstName + (list.length > 1 ? ' (' + list.length + ')' : ''));

  const fd = new FormData();
  for (const f of list) {
    const rel = f.webkitRelativePath || f.name;
    if (asFolder || rel.includes('/') || rel.includes('\\')) {
      fd.append('relpath', rel);
    }
    fd.append('file', f, f.name);
  }
  const url = '/local/files?peer=' + encodeURIComponent(peer) + '&mode=' + encodeURIComponent(peerMode(peer)) + (asFolder ? '&folder=1' : '');
  try {
    const r = await fetch(url, { method: 'POST', body: fd, headers: { 'X-Requested-With': 'meshport' }, credentials: 'same-origin' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    for (const m of d.items || []) upsertMsg(m);
  } catch (e) {
    toast(mpText('傳送檔案失敗：') + e.message, true);
  } finally {
    S.uploading.delete(tempId);
    if (S.view === 'files') updateUploadBar();
  }
}

// ---------- files (Astra card language + incremental progress updates) ----------
let filesEls = null;

function pickPeerAndUpload(asFolder) {
  const peers = [...S.peers.values()];
  if (!peers.length) { toast(mpText('沒有可見的裝置'), true); return; }
  const openPicker = (peerId) => {
    const inp = h('input', {
      type: 'file', multiple: true, hidden: true,
      ...(asFolder ? { webkitdirectory: '' } : {}),
      onchange: (e) => {
        uploadFiles(peerId, e.target.files, asFolder);
        e.target.value = '';
        inp.remove();
      },
    });
    document.body.append(inp);
    inp.click();
  };
  if (S.peer && S.peers.has(S.peer)) { openPicker(S.peer); return; }
  const dlg = createDialog('narrow', asFolder ? mpText('傳送資料夾') : mpText('傳送檔案'));
  let selectedPeer = peers.find((p) => p.online)?.id || peers[0].id;
  const sel = mpSelect({
    label: mpText('選擇接收裝置'),
    value: selectedPeer,
    searchable: peers.length >= 6,
    options: peers.map((p) => ({ value: p.id, label: p.name, desc: p.online ? mpText('線上') : fmtAgo(p.last_seen_at) })),
    onChange: (v) => { selectedPeer = v; },
  });
  dlg.append(h('div', { class: 'mp-dialog-form' },
    h('div', { class: 'mp-dialog-head' },
      h('h2', null, asFolder ? mpText('傳送資料夾') : mpText('傳送檔案')),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': mpText('關閉'), onclick: () => dlg.close() }, icon('x', 18))),
    h('label', { class: 'field' }, h('span', null, mpText('目標裝置')), sel),
    h('div', { class: 'row', style: 'justify-content:flex-end' },
      h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, mpText('取消')),
      h('button', { type: 'button', class: 'btn primary', onclick: () => { dlg.close(); openPicker(selectedPeer); } }, mpText('繼續')))));
  document.body.append(dlg);
  dlg.showModal();
}

function visibleTransfers() {
  return [...S.xfers.values()].filter((t) => !S.clearedXfers.has(t.id)).sort((a, b) => b.started - a.started);
}

function transferStateTag(state) {
  return {
    running: [mpText('傳輸中'), 'accent'],
    queued: [mpText('排隊中'), 'warn'],
    done: [mpText('完成'), 'ok'],
    failed: [mpText('失敗'), 'bad'],
    canceled: [mpText('已取消'), ''],
  }[state] || [state, ''];
}

function transferCardEl(t) {
  const [lbl, cls] = transferStateTag(t.state);
  const pct = t.size ? (100 * t.done / t.size) : 0;
  const pt = t.path ? pathTag(t.path) : null;
  const acts = [];
  if (t.state === 'running' || t.state === 'queued') {
    acts.push(h('button', { type: 'button', class: 'btn sm danger', onclick: () => guard(() => api('POST', '/local/transfers/' + encodeURIComponent(t.id) + '/cancel')) }, mpText('取消')));
  } else if (t.state === 'done' && t.local && t.msg_id) {
    acts.push(h('a', { class: 'btn sm', href: '/local/files/' + encodeURIComponent(t.msg_id) + '/download' }, icon('download', 14), mpText('下載副本')));
    if (hasCap('open')) {
      acts.push(h('button', { type: 'button', class: 'btn sm', onclick: () => guard(() => api('POST', '/local/files/' + encodeURIComponent(t.msg_id) + '/open')) }, mpText('開啟')));
      if (S.state.platform !== 'android') {
        acts.push(h('button', { type: 'button', class: 'btn sm', onclick: () => guard(() => api('POST', '/local/files/' + encodeURIComponent(t.msg_id) + '/open?folder=1')) }, mpText('顯示於資料夾')));
      }
    }
  }
  return h('div', { class: 'xfer-card', 'data-xfer-row': t.id },
    h('div', { class: 'xfer-card-top' },
      h('div', { class: 'xfer-icon' }, icon(t.dir === 'send' ? 'send' : 'download', 19)),
      h('div', { class: 'grow', style: 'min-width:0' },
        h('div', { class: 'xfer-title', title: t.name }, t.name),
        h('div', { class: 'xfer-meta' },
          h('span', null, (t.dir === 'send' ? mpText('傳給 ') : mpText('來自 ')) + t.peer_name),
          h('span', { class: 'tabular' }, fmtBytes(t.size)),
          pt ? h('span', { class: 'tag ' + pt[1] }, pt[0]) : null,
          h('span', { class: 'tag ' + cls, title: t.error || '' }, lbl + (t.error ? '：' + t.error : '')))),
      acts.length ? h('div', { class: 'xfer-actions' }, acts) : null),
    (t.state === 'running' || t.state === 'queued')
      ? h('div', null,
          h('div', { class: 'progress' }, h('i', { style: 'width:' + pct.toFixed(1) + '%' })),
          h('div', { class: 'small muted tabular xfer-rate', style: 'margin-top:4px' },
            (t.state === 'queued' ? mpText('排隊中') : pct.toFixed(0) + '% · ' + fmtBytes(t.done) + ' / ' + fmtBytes(t.size) + (t.rate_bps ? ' · ' + fmtBytes(t.rate_bps) + '/s' : ''))))
      : null);
}

function patchTransferRow(t) {
  if (!filesEls?.list) return;
  const list = filesEls.list;
  const existing = list.querySelector('[data-xfer-row="' + CSS.escape(t.id) + '"]');
  if (existing && t.state === 'running') {
    const pct = t.size ? (100 * t.done / t.size) : 0;
    const fill = existing.querySelector('.progress > i');
    const rate = existing.querySelector('.xfer-rate');
    if (fill && rate) {
      fill.style.width = pct.toFixed(1) + '%';
      rate.textContent = pct.toFixed(0) + '% · ' + fmtBytes(t.done) + ' / ' + fmtBytes(t.size) + (t.rate_bps ? ' · ' + fmtBytes(t.rate_bps) + '/s' : '');
      return;
    }
  }
  const next = transferCardEl(t);
  if (existing) existing.replaceWith(next);
  else {
    const empty = list.querySelector('.empty');
    if (empty) empty.remove();
    list.prepend(next);
  }
}

function updateFilesHeroStats() {
  if (!filesEls?.stats) return;
  const list = visibleTransfers();
  const active = list.filter((t) => t.state === 'running' || t.state === 'queued').length;
  const finished = list.filter((t) => t.state === 'done' || t.state === 'failed' || t.state === 'canceled').length;
  filesEls.stats.replaceChildren(
    h('span', { class: 'hero-stat' }, mpText('進行中：'), h('b', null, active)),
    h('span', { class: 'hero-stat' }, mpText('總紀錄：'), h('b', null, list.length)),
  );
  if (filesEls.clearBtn) filesEls.clearBtn.disabled = finished === 0;
}

function updateUploadBar() {
  if (!filesEls?.uploadBar) return;
  const items = [...S.uploading.values()];
  if (!items.length) {
    filesEls.uploadBar.hidden = true;
    filesEls.uploadBar.replaceChildren();
    return;
  }
  const first = items[0];
  filesEls.uploadBar.hidden = false;
  filesEls.uploadBar.replaceChildren(
    h('div', { class: 'spinner', style: 'width:16px;height:16px;border-width:2px' }),
    h('span', { class: 'grow' }, mpText('正在準備與傳送：') + first.name + (items.length > 1 ? ' (+' + (items.length - 1) + ')' : '')));
}

function renderFiles() {
  const items = visibleTransfers();
  const list = h('div', { class: 'xfer-list' },
    items.length ? items.map(transferCardEl) : h('div', { class: 'empty' }, mpText('目前沒有傳輸。按上方按鈕，或在聊天視窗按迴紋針／拖入檔案即可傳送。')));
  const stats = h('div', { class: 'hero-stats' });
  const uploadBar = h('div', { class: 'upload-bar', hidden: true });
  const clearBtn = h('button', {
    type: 'button', class: 'btn sm',
    onclick: () => {
      for (const t of S.xfers.values()) {
        if (t.state === 'done' || t.state === 'failed' || t.state === 'canceled') S.clearedXfers.add(t.id);
      }
      render();
    },
  }, icon('trash', 14), mpText('清除已完成'));

  filesEls = { list, stats, uploadBar, clearBtn };
  updateFilesHeroStats();
  updateUploadBar();

  return h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('h1', { class: 'grow' }, mpText('檔案傳輸')),
      clearBtn),
    h('div', { class: 'card device-hero' },
      h('div', { class: 'grow' },
        h('span', { class: 'tag accent' }, mpText('端到端加密傳輸')),
        h('h2', null, mpText('檔案與資料夾')),
        h('div', { class: 'small muted' }, mpText('下載資料夾：') + (S.state.settings.download_dir || '—')),
        stats,
        h('div', { class: 'row', style: 'margin-top:12px' },
          h('button', { type: 'button', class: 'btn primary', onclick: () => pickPeerAndUpload(false) }, icon('send', 16), mpText('傳送檔案')),
          h('button', { type: 'button', class: 'btn', onclick: () => pickPeerAndUpload(true) }, icon('folder', 16), mpText('傳送資料夾'))))),
    uploadBar,
    h('div', { class: 'card' }, list));
}

// ---------- FRP (Astra card language) ----------
let frpEls = null;
function renderFRP() {
  const status = h('div');
  const maps = h('div', null, h('div', { class: 'empty' }, mpText('載入中…')));
  const level = S.state.device.level;
  frpEls = { status, maps };
  const page = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('h1', { class: 'grow' }, mpText('FRP 映射')),
      h('label', { class: 'row small muted' }, mpText('內建 frpc'),
        h('span', { class: 'switch' },
          h('input', {
            type: 'checkbox', checked: S.state.settings.frpc,
            onchange: async (e) => {
              const r = await guard(() => api('PATCH', '/local/settings', { frpc: e.target.checked }));
              if (r) {
                S.state.settings = r;
                const fs = await api('GET', '/local/frpc').catch(() => null);
                if (fs) { S.frpc = fs; renderFRPCStatus(); }
                loadMappings();
              }
            },
          }), h('span'))),
      h('button', {
        type: 'button', class: 'btn',
        onclick: async () => {
          const r = await guard(() => api('POST', '/local/frpc/reload'), mpText('已重新載入'));
          if (r) { S.frpc = r; renderFRPCStatus(); loadMappings(); }
        },
      }, icon('refresh', 16), mpText('重新載入'))),
    LEVEL_RANK[level] < 2
      ? h('div', { class: 'card' }, mpText('目前等級為 '), h('b', null, levelLabel(level)), mpText('，需要 member 以上等級才能建立映射。可以請 admin 等級的裝置替你申請，或請管理員調整。'))
      : null,
    h('div', { class: 'card' }, h('h2', null, mpText('執行狀態')), status),
    h('div', { class: 'card' },
      h('div', { class: 'row', style: 'margin-bottom:12px' },
        h('h2', { style: 'margin:0', class: 'grow' }, mpText('我的映射')),
        LEVEL_RANK[level] >= 2
          ? h('button', { type: 'button', class: 'btn primary', onclick: () => openMappingForm() }, icon('plus', 16), mpText('新增映射'))
          : null),
      maps));
  api('GET', '/local/frpc').then((r) => { S.frpc = r; renderFRPCStatus(); loadMappings(); }).catch(() => {});
  loadMappings();
  return page;
}

function frpcProxyMap() {
  const map = new Map();
  if (S.frpc && Array.isArray(S.frpc.nodes)) {
    for (const n of S.frpc.nodes) {
      for (const p of n.proxies || []) map.set(p.name, p);
    }
  }
  return map;
}

function renderFRPCStatus() {
  if (!frpEls) return;
  const st = S.frpc;
  if (!st) return;
  const kids = [];
  if (!st.enabled) kids.push(h('div', { class: 'muted small' }, mpText('內建 frpc 已關閉。映射仍會保存在伺服器上，但這台裝置不會發布任何服務。')));
  if (st.error) kids.push(h('div', { class: 'err small' }, st.error));
  if (st.enabled && (!st.nodes || !st.nodes.length)) kids.push(h('div', { class: 'muted small' }, mpText('沒有啟用中的映射。')));
  for (const n of st.nodes || []) {
    const nodeBox = h('div', { class: 'frp-node' },
      h('div', { class: 'row', style: 'margin-bottom:4px' },
        h('b', null, mpText('節點 ') + n.node),
        n.error ? h('span', { class: 'err small' }, n.error) : null));
    for (const p of n.proxies || []) {
      const ok = p.phase === 'running';
      nodeBox.append(h('div', { class: 'frp-proxy' },
        h('i', { class: 'dot ' + (ok ? 'ok' : p.err ? 'bad' : 'warn') }),
        h('b', null, p.name),
        h('span', { class: 'tag' }, p.type || ''),
        h('span', { class: 'tag ' + (ok ? 'ok' : p.err ? 'bad' : 'warn') }, frpPhaseLabel(p.phase)),
        p.local_ok === true ? h('span', { class: 'tag ok' }, mpText('本機可達')) : null,
        p.local_ok === false ? h('span', { class: 'tag bad', title: p.local_err || '' }, mpText('本機不可達')) : null,
        p.remote_addr ? h('code', null, p.remote_addr) : null,
        p.err ? h('span', { class: 'err small' }, p.err) : null));
    }
    kids.push(nodeBox);
  }
  frpEls.status.replaceChildren(...kids);
}

async function loadMappings() {
  const r = await guard(() => dev('GET', 'me/mappings'));
  if (!r || !frpEls) return;
  if (!r.items || !r.items.length) {
    frpEls.maps.replaceChildren(h('div', { class: 'empty' }, mpText('尚未建立映射')));
    return;
  }
  const pmap = frpcProxyMap();
  const cards = r.items.map((m) => {
    const live = pmap.get(m.name);
    const isHttp = m.proto === 'http' || m.proto === 'https';
    const isSecret = m.proto === 'stcp' || m.proto === 'xtcp';
    const secretVal = m.secret_key || '';
    const secretSpan = isSecret ? h('code', { class: 'muted' }, '••••••••') : null;
    let secretShown = false;
    const pubUrl = m.public_addr && isHttp
      ? (m.public_addr.startsWith('http') ? m.public_addr : m.proto + '://' + m.public_addr)
      : null;

    return h('div', { class: 'frp-card' },
      h('div', { class: 'frp-card-top' },
        h('div', { class: 'grow', style: 'min-width:0' },
          h('div', { class: 'row' },
            h('span', { class: 'frp-title' }, m.name),
            h('span', { class: 'tag' }, m.proto),
            h('span', { class: 'tag ' + (m.status === 'online' ? 'ok' : m.enabled ? 'warn' : ''), title: m.last_error || '' },
              m.enabled ? frpPhaseLabel(m.status || 'offline') : mpText('已停止')),
            live && live.local_ok === true ? h('span', { class: 'tag ok' }, mpText('本機可達')) : null,
            live && live.local_ok === false ? h('span', { class: 'tag bad', title: live.local_err || '' }, mpText('本機不可達')) : null),
          h('div', { class: 'frp-meta', style: 'margin-top:4px' },
            h('span', null, m.node),
            h('code', null, (m.local_ip || '127.0.0.1') + ':' + m.local_port),
            m.last_error ? h('span', { class: 'err small' }, m.last_error) : null)),
        h('div', { class: 'frp-actions' },
          h('button', {
            type: 'button', class: 'btn sm',
            onclick: async () => {
              await guard(() => dev('POST', 'me/mappings/' + m.id + '/' + (m.enabled ? 'stop' : 'start')), m.enabled ? mpText('已停止') : mpText('已啟動'));
              loadMappings();
            },
          }, icon(m.enabled ? 'pause' : 'play', 14), m.enabled ? mpText('停止') : mpText('啟動')),
          h('button', { type: 'button', class: 'btn sm', onclick: () => openMappingForm(m) }, mpText('編輯')),
          h('button', {
            type: 'button', class: 'icon-btn danger', title: mpText('刪除'), 'aria-label': mpText('刪除'),
            onclick: async () => {
              if (confirm(mpText('刪除映射「') + m.name + '」？')) {
                await guard(() => dev('DELETE', 'me/mappings/' + m.id), mpText('已刪除'));
                loadMappings();
              }
            },
          }, icon('trash', 17)))),
      m.public_addr
        ? h('div', { class: 'frp-addr-row' },
            h('code', null, m.public_addr),
            h('button', { type: 'button', class: 'btn sm ghost', onclick: () => copyText(m.public_addr, mpText('已複製位址')) }, icon('copy', 14), mpText('複製')),
            pubUrl ? h('a', { class: 'btn sm ghost', href: pubUrl, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 14), mpText('開啟')) : null)
        : null,
      isSecret && secretVal
        ? h('div', { class: 'frp-secret' },
            h('span', { class: 'muted' }, mpText('共用密鑰') + ':'),
            secretSpan,
            h('button', {
              type: 'button', class: 'icon-btn', title: mpText('顯示／隱藏'), 'aria-label': mpText('顯示／隱藏'),
              onclick: () => { secretShown = !secretShown; secretSpan.textContent = secretShown ? secretVal : '••••••••'; },
            }, icon('eye', 15)),
            h('button', { type: 'button', class: 'icon-btn', title: mpText('複製'), 'aria-label': mpText('複製'), onclick: () => copyText(secretVal, mpText('已複製密鑰')) }, icon('copy', 15)))
        : null);
  });
  frpEls.maps.replaceChildren(h('div', { class: 'frp-list' }, cards));
}

async function openMappingForm(edit) {
  const nodes = await guard(() => dev('GET', 'frp/nodes'));
  if (!nodes) return;
  if (!nodes.items.length) { toast(mpText('伺服器沒有可用的 frps 節點'), true); return; }

  let nodeVal = edit ? edit.node_id : nodes.items[0].id;
  let protoVal = edit ? edit.proto : 'tcp';

  const nodeSelect = mpSelect({
    label: mpText('frps 節點'),
    value: nodeVal,
    options: nodes.items.map((n) => ({
      value: n.id,
      label: n.name + (n.region ? (mpLanguage() === 'en' ? ' (' : '（') + n.region + (mpLanguage() === 'en' ? ')' : '）') : ''),
      desc: n.public_addr,
    })),
    onChange: (v) => { nodeVal = v; sync(); },
  });
  const protoSelect = mpSelect({
    label: mpText('協定'),
    value: protoVal,
    options: ['tcp', 'udp', 'http', 'https', 'stcp', 'xtcp'].map((p) => ({ value: p, label: p.toUpperCase() })),
    onChange: (v) => { protoVal = v; sync(); },
  });

  const f = {
    name: h('input', { class: 'input', value: edit ? edit.name : '', placeholder: 'ssh-laptop' }),
    lip: h('input', { class: 'input', value: edit ? edit.local_ip : '127.0.0.1' }),
    lport: h('input', { class: 'input tabular', type: 'number', min: 1, max: 65535, value: edit ? edit.local_port : '' }),
    rport: h('input', { class: 'input tabular', type: 'number', min: 1, max: 65535, value: edit && edit.remote_port ? edit.remote_port : '' }),
    sub: h('input', { class: 'input', value: edit ? edit.subdomain : '' }),
    domains: h('input', { class: 'input', value: edit && edit.domains ? edit.domains.join(', ') : '', placeholder: 'a.example.com, b.example.com' }),
    secret: h('input', { class: 'input', value: '', placeholder: edit ? mpText('（不變更）') : mpText('留空自動產生') }),
    enc: h('input', { type: 'checkbox', checked: edit ? edit.use_encryption : true }),
    comp: h('input', { type: 'checkbox', checked: edit ? edit.use_compression : false }),
    bw: h('input', { class: 'input', value: edit ? edit.bandwidth_limit : '', placeholder: mpText('例如 1MB') }),
  };

  const nodeInfo = h('div', { class: 'small muted' });
  const preview = h('div', { class: 'frp-addr-row small' });
  const portRow = h('label', { class: 'field' }, h('span', null, mpText('遠端埠')), f.rport, nodeInfo);
  const httpRows = h('div', { class: 'grid2' },
    h('label', { class: 'field' }, h('span', null, mpText('子網域')), f.sub),
    h('label', { class: 'field' }, h('span', null, mpText('自訂網域')), f.domains));
  const secretRow = h('label', { class: 'field' }, h('span', null, mpText('共用密鑰')), f.secret);

  const sync = () => {
    const p = protoVal;
    const n = nodes.items.find((x) => x.id === nodeVal) || {};
    portRow.hidden = !(p === 'tcp' || p === 'udp');
    httpRows.hidden = !(p === 'http' || p === 'https');
    secretRow.hidden = !(p === 'stcp' || p === 'xtcp');
    nodeInfo.textContent = mpText('允許的埠：') + (n.allow_ports || mpText('不限')) + (n.subdomain_host ? mpText('；子網域後綴：') + n.subdomain_host : '');
    let addr = '';
    if (p === 'tcp' || p === 'udp') {
      addr = (n.public_addr || 'host') + ':' + (f.rport.value || '<port>');
    } else if (p === 'http' || p === 'https') {
      const dom = f.domains.value.split(',')[0]?.trim();
      const sub = f.sub.value.trim();
      addr = p + '://' + (dom || (sub ? sub + '.' + (n.subdomain_host || 'domain') : '<subdomain>'));
    } else {
      addr = p + '://' + (f.name.value.trim() || '<name>');
    }
    preview.replaceChildren(h('span', { class: 'muted' }, mpText('預覽對外位址：')), h('code', null, addr));
  };
  [f.name, f.rport, f.sub, f.domains].forEach((el) => el.addEventListener('input', sync));
  sync();

  const err = h('div', { class: 'err small', role: 'alert' });
  const submitBtn = h('button', { class: 'btn primary', type: 'submit' }, edit ? mpText('儲存') : mpText('建立'));
  const dlg = createDialog('wide', edit ? mpText('編輯映射') : mpText('新增映射'));
  const form = h('form', {
    class: 'mp-dialog-form',
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const name = f.name.value.trim();
      const lport = Number(f.lport.value);
      if (!name) { err.textContent = mpText('請輸入映射名稱'); return; }
      if (!Number.isInteger(lport) || lport < 1 || lport > 65535) { err.textContent = mpText('本機連接埠必須在 1–65535 之間'); return; }
      const p = protoVal;
      const body = {
        name, node: nodeVal, proto: p, local_ip: f.lip.value.trim() || '127.0.0.1', local_port: lport,
        use_encryption: f.enc.checked, use_compression: f.comp.checked, bandwidth_limit: f.bw.value.trim(),
      };
      if (p === 'tcp' || p === 'udp') {
        const rp = Number(f.rport.value);
        if (!Number.isInteger(rp) || rp < 1 || rp > 65535) { err.textContent = mpText('遠端連接埠必須在 1–65535 之間'); return; }
        body.remote_port = rp;
      }
      if (p === 'http' || p === 'https') {
        const sub = f.sub.value.trim();
        const doms = f.domains.value.split(',').map((s) => s.trim()).filter(Boolean);
        if (!sub && !doms.length) { err.textContent = mpText('請填寫子網域或自訂網域'); return; }
        body.subdomain = sub;
        body.domains = doms;
      }
      if ((p === 'stcp' || p === 'xtcp') && f.secret.value) body.secret_key = f.secret.value;
      submitBtn.disabled = true;
      try {
        const r = edit ? await dev('PATCH', 'me/mappings/' + edit.id, body) : await dev('POST', 'me/mappings', body);
        dlg.close();
        toast((edit ? mpText('已更新') : mpText('已建立')) + (r && r.public_addr ? '：' + r.public_addr : ''));
        loadMappings();
      } catch (ex) {
        err.textContent = ex.message;
      } finally {
        submitBtn.disabled = false;
      }
    },
  },
  h('div', { class: 'mp-dialog-head' },
    h('h2', null, edit ? mpText('編輯映射') : mpText('新增映射')),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': mpText('關閉'), onclick: () => dlg.close() }, icon('x', 18))),
  h('div', { class: 'grid2' },
    h('label', { class: 'field' }, h('span', null, mpText('名稱')), f.name),
    h('label', { class: 'field' }, h('span', null, mpText('協定')), protoSelect)),
  h('label', { class: 'field' }, h('span', null, mpText('frps 節點')), nodeSelect),
  h('div', { class: 'grid2' },
    h('label', { class: 'field' }, h('span', null, mpText('本機 IP')), f.lip),
    h('label', { class: 'field' }, h('span', null, mpText('本機埠')), f.lport)),
  portRow, httpRows, secretRow, preview,
  h('div', { class: 'row' },
    h('label', { class: 'row small' }, f.enc, mpText('加密')),
    h('label', { class: 'row small' }, f.comp, mpText('壓縮')),
    h('label', { class: 'field grow' }, h('span', null, mpText('頻寬上限')), f.bw)),
  err,
  h('div', { class: 'row', style: 'justify-content:flex-end' },
    h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, mpText('取消')),
    submitBtn));
  dlg.append(form);
  document.body.append(dlg);
  dlg.showModal();
}

// ---------- devices ----------
function appearanceButton() {
  return h('button', { class: 'btn', type: 'button', onclick: appearance.open }, icon('palette', 16), mpText('外觀'));
}

let deviceQuery = '';
function renderDevices() {
  const me = S.state.device;
  const os = S.state.os || S.state.platform;
  const grants = h('div', null, h('div', { class: 'muted' }, mpText('載入中…')));
  const peers = [...S.peers.values()].sort((a, b) =>
    a.online === b.online ? a.name.localeCompare(b.name) : a.online ? -1 : 1,
  );
  const isAdmin = me.level === 'admin';
  const [cls, label] = statusInfo();
  const list = h('div', { class: 'list' });
  const search = h('input', {
    type: 'search',
    class: 'input',
    value: deviceQuery,
    placeholder: mpText('搜尋裝置'),
    'aria-label': mpText('搜尋裝置'),
  });
  const searchWrap = h('div', { class: 'search-wrap device-search' }, icon('search', 16), search);
  const count = h('span', { class: 'small muted tabular' });

  function actions(p) {
    const file = h('input', {
      type: 'file', multiple: true, hidden: true,
      onchange: (e) => {
        uploadFiles(p.id, e.target.files, false);
        e.target.value = '';
      },
    });
    return h('div', { class: 'row peer-actions' },
      file,
      h('button', { type: 'button', class: 'btn sm', onclick: () => file.click() }, icon('send', 15), mpText('傳送檔案')),
      h('button', { type: 'button', class: 'btn sm', onclick: () => { go('chat'); openPeer(p.id); } }, icon('chat', 15), mpText('傳訊')),
      isAdmin ? h('button', { type: 'button', class: 'btn sm', onclick: () => grantForm(p) }, mpText('申請等級')) : null);
  }
  function filter() {
    deviceQuery = search.value;
    const found = peers.filter((p) =>
      [p.name, p.os, p.did, p.group].join(' ').toLowerCase().includes(deviceQuery.trim().toLowerCase()),
    );
    count.textContent = String(found.length);
    list.replaceChildren(
      ...found.map((p) => {
        const bar = actions(p);
        const more = h('button', {
          type: 'button', class: 'icon-btn peer-more',
          'aria-label': mpText('更多操作'), 'aria-expanded': 'false',
          onclick: () => more.setAttribute('aria-expanded', String(bar.classList.toggle('expanded'))),
        }, icon('more', 19));
        return h('div', { class: 'list-item peer-row' },
          systemIcon(p.os || p.platform || ''),
          h('div', { class: 'grow' },
            h('div', { class: 'row' },
              h('b', null, p.name),
              h('span', { class: 'tag' }, levelLabel(p.level)),
              p.group ? h('span', { class: 'tag' }, p.group) : null),
            h('div', { class: 'small muted peer-meta' },
              p.os,
              h('span', { class: p.online ? 'connected' : '' }, p.online ? mpText('線上') : fmtAgo(p.last_seen_at))),
            h('div', { class: 'small muted' },
              [p.did, p.user, p.lan_ip ? 'LAN ' + p.lan_ip : ''].filter(Boolean).join(' · '))),
          more, bar);
      }),
    );
    if (!found.length) list.append(h('div', { class: 'empty' }, deviceQuery ? mpText('沒有匹配的裝置') : mpText('沒有可見的裝置')));
  }
  search.oninput = filter;
  filter();

  const page = h('div', { class: 'page devices' },
    h('div', { class: 'page-head' },
      h('h1', { class: 'grow' }, mpText('我的裝置')),
      h('button', { type: 'button', class: 'btn primary', onclick: () => loadPeers(true) }, icon('refresh', 16), mpText('重新整理'))),
    h('div', { class: 'card device-hero' },
      h('div', { class: 'grow' },
        h('span', { class: 'tag accent' }, mpText('這台裝置')),
        h('h2', null, me.name),
        h('div', { class: 'peer-meta muted' }, os, h('span', { class: 'pill' }, h('i', { class: 'dot ' + cls }), label)),
        h('details', { class: 'device-details' },
          h('summary', null, mpText('裝置詳情')),
          h('div', { class: 'mono' }, me.id, me.did ? ' · ' + me.did : ''),
          h('div', null, mpText('等級'), ' · ', levelLabel(me.level)),
          isAdmin ? h('div', { class: 'small muted' }, mpText('可替其他裝置申請等級（需管理員審批）')) : null,
          h('button', { type: 'button', class: 'btn sm', onclick: openKeyView }, icon('key', 15), mpText('查看自己的密鑰')))),
      systemIcon(os)),
    h('div', { class: 'section-title row' }, h('h2', { class: 'grow' }, mpText('其他裝置'), ' ', count), searchWrap),
    h('div', { class: 'card device-list' }, list),
    h('div', { class: 'card' }, h('h2', null, mpText('等級申請')), grants));

  dev('GET', 'me/grants')
    .then((r) => {
      if (!r.items || !r.items.length) {
        grants.replaceChildren(h('div', { class: 'muted small' }, mpText('沒有相關的申請')));
        return;
      }
      const tag = (s) => ({ pending: 'warn', approved: 'ok', rejected: 'bad', expired: '', revoked: 'bad' })[s] || '';
      grants.replaceChildren(
        h('div', { class: 'scroll-x' },
          h('table', { class: 'tbl' },
            h('thead', null, h('tr', null,
              ...[mpText('目標'), mpText('等級'), mpText('期限'), mpText('申請者'), mpText('狀態'), mpText('時間')].map((x) => h('th', null, x)))),
            h('tbody', null, r.items.map((g) => h('tr', null,
              h('td', null, g.target),
              h('td', null, (g.prev_level ? levelLabel(g.prev_level) + ' → ' : '') + levelLabel(g.level)),
              h('td', null, g.duration),
              h('td', null, g.requester),
              h('td', null, h('span', { class: 'tag ' + tag(g.status), title: g.decision_note || '' }, grantStatusLabel(g.status))),
              h('td', { class: 'small muted' }, g.created_at ? fmtAgo(g.created_at) : '')))))));
    })
    .catch((e) => grants.replaceChildren(h('div', { class: 'err small' }, e.message)));
  return page;
}

function grantForm(p) {
  const myRank = LEVEL_RANK[S.state.device.level] || 0;
  const levelOpts = ['guest', 'member', 'admin']
    .filter((l) => LEVEL_RANK[l] <= myRank)
    .map((l) => ({ value: l, label: levelLabel(l) }));
  let levelVal = levelOpts[0] ? levelOpts[0].value : 'guest';
  let durVal = '7d';

  const levelSelect = mpSelect({
    label: mpText('等級'),
    value: levelVal,
    options: levelOpts,
    onChange: (v) => { levelVal = v; },
  });
  const durSelect = mpSelect({
    label: mpText('期限'),
    value: durVal,
    options: [
      { value: '1h', label: '1h' },
      { value: '6h', label: '6h' },
      { value: '24h', label: '24h' },
      { value: '7d', label: '7d' },
      { value: '30d', label: '30d' },
      { value: 'perm', label: mpText('永久') },
    ],
    onChange: (v) => { durVal = v; },
  });
  const reason = h('input', { class: 'input', placeholder: mpText('申請原因（管理員審批時會看到）') });
  const err = h('div', { class: 'err small', role: 'alert' });
  const submitBtn = h('button', { class: 'btn primary', type: 'submit' }, mpText('送出申請'));
  const dlg = createDialog('narrow', mpText('申請等級'));
  dlg.append(h('form', {
    class: 'mp-dialog-form',
    onsubmit: async (e) => {
      e.preventDefault();
      submitBtn.disabled = true;
      try {
        await dev('POST', 'grants', { target: p.id, level: levelVal, duration: durVal, reason: reason.value });
        dlg.close();
        toast(mpText('已送出申請，等待管理員審批'));
        if (S.view === 'devices') render();
      } catch (ex) {
        err.textContent = ex.message;
      } finally {
        submitBtn.disabled = false;
      }
    },
  },
  h('div', { class: 'mp-dialog-head' },
    h('h2', null, mpText('替「') + p.name + mpText('」申請等級')),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': mpText('關閉'), onclick: () => dlg.close() }, icon('x', 18))),
  h('div', { class: 'small muted' }, mpText('目前等級：') + levelLabel(p.level) + mpText('。到期後自動恢復原等級。')),
  h('div', { class: 'grid2' },
    h('label', { class: 'field' }, h('span', null, mpText('等級')), levelSelect),
    h('label', { class: 'field' }, h('span', null, mpText('期限')), durSelect)),
  h('label', { class: 'field' }, h('span', null, mpText('原因')), reason),
  err,
  h('div', { class: 'row', style: 'justify-content:flex-end' },
    h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, mpText('取消')),
    submitBtn)));
  document.body.append(dlg);
  dlg.showModal();
}

// ---------- settings ----------
function renderSettings() {
  const st = S.state, s = st.settings, d = st.device;
  const save = async (patch, msg) => {
    const r = await guard(() => api('PATCH', '/local/settings', patch), msg || mpText('已儲存'));
    if (r) { S.state.settings = r; applyTheme(); }
    return r;
  };
  const toggle = (key, label, desc) => h('div', { class: 'row', style: 'padding:8px 0' },
    h('div', { class: 'grow' }, h('div', null, label), desc ? h('div', { class: 'small muted' }, desc) : null),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: s[key], onchange: (e) => save({ [key]: e.target.checked }) }), h('span')));
  const name = h('input', { class: 'input', value: d.name });
  const dl = h('input', { class: 'input', value: s.download_dir });
  const modeSeg = h('div', { class: 'seg' },
    ['auto', 'p2p', 'relay'].map((m) => h('button', {
      type: 'button', class: s.mode === m ? 'on' : '',
      onclick: async () => { if (await save({ mode: m })) render(); },
    }, modeLabel(m))));

  // Unified Appearance card near top of Settings: 4-option mode control + customize button
  const currentThemeMode = appearance.isCustom() ? 'custom' : (s.theme || 'system');
  const themeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': mpText('外觀') },
    [
      ['system', mpText('跟隨系統')],
      ['light', mpText('淺色')],
      ['dark', mpText('深色')],
      ['custom', mpText('自訂')],
    ].map(([v, label]) => h('button', {
      type: 'button',
      class: currentThemeMode === v ? 'on' : '',
      onclick: async () => {
        if (v === 'custom') { appearance.open(); return; }
        if (await save({ theme: v })) {
          await appearance.resetPalette(v);
          render();
        }
      },
    }, label)));

  const overrides = Object.entries(s.peer_modes || {});
  const logs = h('pre', { class: 'log', hidden: true });
  const [cls, label] = statusInfo();

  return h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('h1', null, mpText('設定'))),
    h('div', { class: 'card' },
      h('h2', null, mpText('外觀')),
      themeSeg,
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('span', { class: 'grow small muted' }, mpText('配色與背景')),
        h('button', { type: 'button', class: 'btn', onclick: appearance.open }, icon('palette', 16), mpText('自訂配色與背景')))),
    h('div', { class: 'card row' }, h('span', { class: 'grow' }, mpText('語言 / Language')), mpLanguagePicker()),
    h('div', { class: 'card' }, updateControls()),
    h('div', { class: 'card' }, h('h2', null, mpText('連線')),
      h('dl', { class: 'kv' },
        h('dt', null, mpText('狀態')), h('dd', null, h('span', { class: 'pill' }, h('i', { class: 'dot ' + cls }), label), st.error ? h('div', { class: 'small err' }, st.error) : null),
        h('dt', null, mpText('伺服器')), h('dd', null, st.server),
        h('dt', null, mpText('版本')), h('dd', null, st.version + ' · ' + st.platform)),
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { type: 'button', class: 'btn', onclick: () => guard(() => api('POST', '/local/reconnect'), mpText('重新連線中')) }, icon('refresh', 15), mpText('重新連線')))),
    h('div', { class: 'card' }, h('h2', null, mpText('這台裝置')),
      h('label', { class: 'field' }, h('span', null, mpText('裝置名稱')),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, name), h('button', { type: 'button', class: 'btn', onclick: () => save({ name: name.value }) }, mpText('儲存')))),
      h('dl', { class: 'kv', style: 'margin-top:12px' },
        h('dt', null, mpText('裝置 ID')), h('dd', { class: 'mono' }, d.id),
        h('dt', null, mpText('等級')), h('dd', null, levelLabel(d.level))),
      h('div', { style: 'margin-top:12px' },
        h('button', { class: 'btn', type: 'button', onclick: openKeyView }, icon('key', 15), mpText('查看自己的密鑰')))),
    h('div', { class: 'card' }, h('h2', null, mpText('傳輸模式')),
      modeSeg, h('p', { class: 'small muted' }, modeDesc(s.mode || 'auto')),
      overrides.length
        ? h('div', null,
            h('div', { class: 'small muted', style: 'margin:8px 0 4px' }, mpText('個別裝置的設定')),
            overrides.map(([pid, m]) => h('div', { class: 'row small', style: 'padding:3px 0' },
              h('span', { class: 'grow' }, (S.peers.get(pid) || {}).name || pid),
              h('span', { class: 'tag' }, modeLabel(m)),
              h('button', { type: 'button', class: 'btn sm ghost', onclick: async () => { if (await save({ peer_modes: { [pid]: '' } })) render(); } }, mpText('移除')))))
        : null),
    h('div', { class: 'card' }, h('h2', null, mpText('檔案與通知')),
      st.platform !== 'android'
        ? h('label', { class: 'field' }, h('span', null, mpText('下載資料夾')),
            h('div', { class: 'row' }, h('div', { class: 'grow' }, dl), h('button', { type: 'button', class: 'btn', onclick: () => save({ download_dir: dl.value }) }, mpText('儲存'))))
        : h('div', { class: 'small muted' }, mpText('接收的檔案存放在：') + s.download_dir),
      toggle('notify', mpText('系統通知'), mpText('收到訊息或檔案時通知'))),
    h('div', { class: 'card' }, h('h2', null, mpText('系統')),
      toggle('frpc', mpText('內建 frpc'), mpText('依伺服器下發的設定發布這台裝置的映射')),
      hasCap('autostart')
        ? toggle('autostart',
            st.platform === 'android' ? mpText('開機後自動啟動') : mpText('登入時自動啟動'),
            st.platform === 'android' ? mpText('開機後在背景保持連線') : mpText('在背景執行並顯示系統匣圖示'))
        : null),
    h('div', { class: 'card' },
      h('h2', null, mpText('加密備份裝置密鑰')),
      h('p', { class: 'small muted' }, mpText('使用密鑰密碼在本機加密身分與 P2P 私鑰，不含聊天紀錄。請使用獨立長密碼，輪替密鑰後重新備份。')),
      h('button', { type: 'button', class: 'btn', onclick: () => openKeyView(true) }, icon('shield', 16), mpText('加密備份裝置密鑰'))),
    h('div', { class: 'card' }, h('h2', null, mpText('安全')),
      h('div', { class: 'row' },
        h('button', {
          type: 'button', class: 'btn',
          onclick: async () => {
            if (confirm(mpText('產生新的身分金鑰並向伺服器輪替？'))) {
              const r = await guard(() => api('POST', '/local/rotate-key'), mpText('金鑰已輪替'));
              if (r) { S.state = r; render(); }
            }
          },
        }, mpText('輪替身分金鑰')),
        h('button', { type: 'button', class: 'btn danger', onclick: resetDevice }, mpText('移除這台裝置的註冊')))),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('h2', { class: 'grow', style: 'margin:0' }, mpText('日誌')),
        h('button', {
          type: 'button', class: 'btn sm',
          onclick: async () => {
            const r = await guard(() => api('GET', '/local/logs'));
            if (r) { logs.hidden = false; logs.textContent = r.lines.join('\n'); logs.scrollTop = logs.scrollHeight; }
          },
        }, mpText('顯示最近日誌'))),
      logs));
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.view === 'chat' && S.peer) markRead(S.peer);
});
boot();
