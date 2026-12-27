/* Shared UI primitives for Meshport client: icon registry, custom mpSelect
 * (desktop anchored glass popover + mobile bottom sheet), Android back stack,
 * visualViewport soft-keyboard hook, native theme bridge, and clipboard helper.
 * Strictly CSP-safe: pure DOM creation, zero eval, zero native pickers. */
'use strict';

// ---------- DOM helpers ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'disabled') el.disabled = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}
const $ = (s, r = document) => r.querySelector(s);

// ---------- Unified Icon Registry (50 linear 24x24 icons) ----------
const SVG_NS = 'http://www.w3.org/2000/svg';
const ICON = {
  chat: "<path d='M7 4h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-5l-4 3.5V17H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z'/><path d='M8.5 9h7M8.5 12.5h4'/>",
  file: "<path d='M13.5 3h-6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z'/><path d='M13.5 3v3.5A1.5 1.5 0 0 0 15 8h3.5'/>",
  folder: "<path d='M3 7a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.5.7l1.8 1.8H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'/>",
  map: "<path d='M9 4L3.5 6.5V20L9 17.5l6 2.5 5.5-2.5V4L15 6.5z'/><path d='M9 4v13.5M15 6.5V20'/>",
  devices: "<path d='M12 17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v.5'/><path d='M8.5 20H12'/><rect x='15' y='10.5' width='6' height='9.5' rx='1.5'/>",
  settings: "<path d='M12 3l7.79 4.5v9L12 21l-7.79-4.5v-9z'/><circle cx='12' cy='12' r='3'/>",
  send: "<path d='M20.5 3.5l-17 6 7 4 4 7z'/><path d='M20.5 3.5l-10 10'/>",
  clip: "<path d='M20 11.5l-8.2 8.2a5 5 0 0 1-7.07-7.07l8.2-8.2a3.394 3.394 0 0 1 4.8 4.8l-8.2 8.2a1.697 1.697 0 0 1-2.4-2.4l7.5-7.5'/>",
  back: "<path d='M19 12H5'/><polyline points='11 6 5 12 11 18'/>",
  chevronDown: "<polyline points='6 9 12 15 18 9'/>",
  chevronRight: "<polyline points='9 6 15 12 9 18'/>",
  check: "<polyline points='5 12.5 9.5 17 19 7.5'/>",
  plus: "<path d='M12 5v14M5 12h14'/>",
  x: "<path d='M6 6l12 12M18 6L6 18'/>",
  trash: "<path d='M4 6.5h16'/><path d='M9 6.5V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v1.5'/><path d='M6 6.5l.8 12.1a2 2 0 0 0 2 1.9h6.4a2 2 0 0 0 2-1.9L18 6.5'/><path d='M10 11v5M14 11v5'/>",
  copy: "<rect x='9' y='9' width='11.5' height='11.5' rx='2.5'/><path d='M6 15h-.5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2H13a2 2 0 0 1 2 2V6'/>",
  refresh: "<path d='M19.75 10A8 8 0 0 0 5.6 7.2L4 9'/><polyline points='4 4.5 4 9 8.5 9'/><path d='M4.25 14A8 8 0 0 0 18.4 16.8L20 15'/><polyline points='20 19.5 20 15 15.5 15'/>",
  search: "<circle cx='11' cy='11' r='6.5'/><path d='M15.6 15.6L20 20'/>",
  link: "<path d='M10 7H8a5 5 0 0 0 0 10h2'/><path d='M14 7h2a5 5 0 0 1 0 10h-2'/><path d='M8.5 12h7'/>",
  unlink: "<path d='M10 7H8a5 5 0 0 0 0 10h2'/><path d='M14 7h2a5 5 0 0 1 0 10h-2'/><path d='M12 3v2.5M12 18.5V21'/>",
  lock: "<rect x='5' y='10.5' width='14' height='10' rx='2.5'/><path d='M8 10.5v-3a4 4 0 0 1 8 0v3'/><path d='M12 14.5v2'/>",
  key: "<circle cx='8' cy='16' r='4.5'/><path d='M11.18 12.82L20 4'/><path d='M17 7l2.5 2.5M14 10l2 2'/>",
  shield: "<path d='M12 3l7 2.5V11c0 4.6-2.9 8-7 10-4.1-2-7-5.4-7-10V5.5z'/><path d='M9 11.8l2.2 2.2 4-4'/>",
  scan: "<path d='M4 8V6a2 2 0 0 1 2-2h2'/><path d='M16 4h2a2 2 0 0 1 2 2v2'/><path d='M20 16v2a2 2 0 0 1-2 2h-2'/><path d='M8 20H6a2 2 0 0 1-2-2v-2'/><path d='M7.5 12h9'/>",
  download: "<path d='M12 4v11'/><polyline points='7.5 10.5 12 15 16.5 10.5'/><path d='M4.5 19.5h15'/>",
  external: "<polyline points='13.5 4 20 4 20 10.5'/><path d='M20 4l-9 9'/><path d='M10 5H6.5A2.5 2.5 0 0 0 4 7.5v10A2.5 2.5 0 0 0 6.5 20h10a2.5 2.5 0 0 0 2.5-2.5V14'/>",
  more: "<circle cx='6' cy='12' r='0.6'/><circle cx='12' cy='12' r='0.6'/><circle cx='18' cy='12' r='0.6'/>",
  recall: "<polyline points='8.5 5 4 9.5 8.5 14'/><path d='M4 9.5h10.5a5 5 0 0 1 0 10H9'/>",
  palette: "<path d='M12 3.5a8.5 8.5 0 0 0 0 17c1.3 0 2-.9 2-1.9 0-1.3-.9-1.6-.9-2.7 0-1 .8-1.7 1.9-1.7h2.2c2 0 3.3-1.4 3.3-3.4C20.5 6.6 16.7 3.5 12 3.5z'/><circle cx='7.5' cy='12' r='0.5'/><circle cx='10' cy='7.8' r='0.5'/><circle cx='15' cy='8.2' r='0.5'/>",
  sun: "<circle cx='12' cy='12' r='4'/><path d='M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.28 5.28l1.42 1.42M17.3 17.3l1.42 1.42M5.28 18.72l1.42-1.42M17.3 6.7l1.42-1.42'/>",
  moon: "<path d='M20 14.2A8.5 8.5 0 1 1 9.8 4A7.6 7.6 0 0 0 20 14.2z'/>",
  monitor: "<rect x='3' y='4' width='18' height='12.5' rx='2.5'/><path d='M12 16.5v4M8 20.5h8'/>",
  power: "<path d='M12 3.5v8'/><path d='M7.05 7.2a7.5 7.5 0 1 0 9.9 0'/>",
  hide: "<path d='M20 4l-6 6'/><polyline points='14 5 14 10 19 10'/><path d='M4 20l6-6'/><polyline points='5 14 10 14 10 19'/>",
  logout: "<path d='M10 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20H10'/><path d='M9.5 12H20'/><polyline points='16 8 20 12 16 16'/>",
  terminal: "<rect x='3' y='4' width='18' height='16' rx='2.5'/><polyline points='7 9 10 12 7 15'/><path d='M12.5 15H17'/>",
  swap: "<path d='M4 8.5h15'/><polyline points='15 4.5 19 8.5 15 12.5'/><path d='M20 15.5H5'/><polyline points='9 11.5 5 15.5 9 19.5'/>",
  alert: "<path d='M10.3 4.5L3.2 17a2 2 0 0 0 1.74 3h14.12a2 2 0 0 0 1.74-3L13.7 4.5a1.96 1.96 0 0 0-3.4 0z'/><path d='M12 9.5v4M12 16.75h.01'/>",
  database: "<path d='M4.5 6a7.5 3 0 0 1 15 0a7.5 3 0 0 1-15 0z'/><path d='M4.5 6v12a7.5 3 0 0 0 15 0V6'/><path d='M4.5 12a7.5 3 0 0 0 15 0'/>",
  users: "<circle cx='9' cy='8' r='3.5'/><path d='M2.5 20a6.5 6.5 0 0 1 13 0'/><path d='M15.5 4.8a3.5 3.5 0 0 1 0 6.4'/><path d='M18 14.2a6.5 6.5 0 0 1 3.5 5.8'/>",
  sessions: "<rect x='3' y='8' width='14' height='12' rx='2.5'/><path d='M3 12h14'/><path d='M7 4.5h11.5A2.5 2.5 0 0 1 21 7v9'/>",
  info: "<circle cx='12' cy='12' r='8.5'/><path d='M12 11.5V16M12 8h.01'/>",
  eye: "<path d='M2.5 12C4.5 8 8 5.5 12 5.5s7.5 2.5 9.5 6.5c-2 4-5.5 6.5-9.5 6.5S4.5 16 2.5 12z'/><circle cx='12' cy='12' r='3'/>",
  eyeOff: "<path d='M9.9 5.8A9.6 9.6 0 0 1 12 5.5c4 0 7.5 2.5 9.5 6.5a13 13 0 0 1-2.6 3.5'/><path d='M5.2 8.2A13 13 0 0 0 2.5 12c2 4 5.5 6.5 9.5 6.5a9.6 9.6 0 0 0 2.8-.4'/><path d='M9.9 9.9a3 3 0 0 0 4.2 4.2'/><path d='M4 4l16 16'/>",
  filter: "<path d='M4 5h16l-6.25 7.5V18l-3.5 2v-7.5z'/>",
  clock: "<circle cx='12' cy='12' r='8.5'/><polyline points='12 7 12 12 15.5 14'/>",
  pause: "<rect x='6.5' y='5' width='3.5' height='14' rx='1'/><rect x='14' y='5' width='3.5' height='14' rx='1'/>",
  play: "<path d='M7.5 4.5v15l12-7.5z'/>",
  image: "<rect x='3' y='4' width='18' height='16' rx='2.5'/><circle cx='8' cy='8.5' r='1.5'/><polyline points='3 17.5 7.5 13.5 11.5 17 16 12 21 17.5'/>",
  wifi: "<path d='M3.16 10.16a12.5 12.5 0 0 1 17.68 0'/><path d='M5.99 12.99a8.5 8.5 0 0 1 12.02 0'/><path d='M8.82 15.82a4.5 4.5 0 0 1 6.36 0'/><path d='M12 19h.01'/>",
};

// ---------- OS / Device Glyphs (11 filled 24x24 icons, fill-rule="evenodd") ----------
const OS_ICON = {
  windows: 'M3 5.4l7.5-1.05v7.05H3zM11.6 4.2L21 2.9v8.5h-9.4zM3 12.6h7.5v7.05L3 18.6zM11.6 12.6H21v8.5l-9.4-1.3z',
  android: 'M2.5 18A9.5 9.5 0 0 1 6.74 10.09L5.23 7.475A.6 .6 0 0 1 6.27 6.875L7.78 9.49A9.5 9.5 0 0 1 16.22 9.49L17.73 6.875A.6 .6 0 0 1 18.77 7.475L17.26 10.09A9.5 9.5 0 0 1 21.5 18zM7.75 13a1 1 0 1 0 0 2a1 1 0 0 0 0-2zM16.25 13a1 1 0 1 0 0 2a1 1 0 0 0 0-2z',
  apple: 'M16.9 12.6c0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.7.8-3.4.8s-1.8-.8-2.9-.8c-1.5 0-2.9.9-3.7 2.2-1.6 2.7-.4 6.8 1.1 9 .8 1.1 1.7 2.3 2.8 2.2 1.1 0 1.6-.7 2.9-.7s1.8.7 2.9.7c1.2 0 2-1.1 2.7-2.2.9-1.2 1.2-2.4 1.2-2.5-.1 0-2.3-.9-2.3-3.6zM14.7 6c.6-.8 1-1.8.9-2.9-.9 0-2 .6-2.6 1.3-.6.7-1.1 1.7-.9 2.8 1 .1 2-.5 2.6-1.2z',
  linux: 'M12 2.5c-2.6 0-4.2 1.9-4.2 4.5 0 1.9-.3 2.9-1.4 4.6-1.2 1.8-1.8 3.4-1.8 5.2-1 .5-1.8 1.3-1.8 2.3 0 1.5 1.9 2.4 4.2 2.4 1.3 0 2.3-.4 2.9-1.1h4.2c.6.7 1.6 1.1 2.9 1.1 2.3 0 4.2-.9 4.2-2.4 0-1-.8-1.8-1.8-2.3 0-1.8-.6-3.4-1.8-5.2-1.1-1.7-1.4-2.7-1.4-4.6 0-2.6-1.6-4.5-4.2-4.5zM10.4 5.5a.8 .8 0 1 0 0 1.6a.8 .8 0 0 0 0-1.6zM13.6 5.5a.8 .8 0 1 0 0 1.6a.8 .8 0 0 0 0-1.6zM12 7.6l-1.5.9 1.5 1 1.5-1zM12 10.6c-2.2 0-3.9 2.6-3.9 5 0 1.9 1.6 3 3.9 3s3.9-1.1 3.9-3c0-2.4-1.7-5-3.9-5z',
  server: 'M5 3.5h14a2 2 0 0 1 2 2V9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2zM7 6.25a1 1 0 1 0 0 2a1 1 0 0 0 0-2zM13 6.5h4.5V8H13zM5 13h14a2 2 0 0 1 2 2v3.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V15a2 2 0 0 1 2-2zM7 15.75a1 1 0 1 0 0 2a1 1 0 0 0 0-2zM13 16h4.5v1.5H13z',
  nas: 'M5.5 3h13A2.5 2.5 0 0 1 21 5.5v11a2.5 2.5 0 0 1-2.5 2.5H18v2h-3v-2H9v2H6v-2h-.5A2.5 2.5 0 0 1 3 16.5v-11A2.5 2.5 0 0 1 5.5 3zM6 6h3v7H6zM10.5 6h3v7h-3zM15 6h3v7h-3zM6 15h3v1.5H6z',
  phone: 'M8 2h8a2.5 2.5 0 0 1 2.5 2.5v15A2.5 2.5 0 0 1 16 22H8a2.5 2.5 0 0 1-2.5-2.5v-15A2.5 2.5 0 0 1 8 2zM7.5 5v12h9V5zM10.5 18.75h3V20h-3z',
  tablet: 'M5.5 2.5h13A2.5 2.5 0 0 1 21 5v14a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 19V5a2.5 2.5 0 0 1 2.5-2.5zM5 5v12.5h14V5zM12 18.5a1 1 0 1 0 0 2a1 1 0 0 0 0-2z',
  laptop: 'M6 4h12a2 2 0 0 1 2 2v10H4V6a2 2 0 0 1 2-2zM6 6v8h12V6zM2 17.5h20v.5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z',
  chip: 'M7.5 5.5H8v-3h1.5v3h5v-3H16v3h.5a2 2 0 0 1 2 2V8h3v1.5h-3v5h3V16h-3v.5a2 2 0 0 1-2 2H16v3h-1.5v-3h-5v3H8v-3h-.5a2 2 0 0 1-2-2V16h-3v-1.5h3v-5h-3V8h3v-.5a2 2 0 0 1 2-2zM9 9v6h6V9z',
  device: 'M12 2l8.66 5v10L12 22l-8.66-5V7zM12 4.8L5.765 8.4v7.2L12 19.2l6.235-3.6V8.4zM12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z',
};

const SVG_PRIM_RE = /<(path|polyline|circle|rect)\s+([^/>]+)\/>/g;
const SVG_ATTR_RE = /([a-zA-Z-]+)='([^']*)'/g;
const ALLOWED_SVG_TAGS = new Set(['path', 'polyline', 'circle', 'rect']);
const ALLOWED_SVG_ATTRS = new Set(['d', 'points', 'cx', 'cy', 'r', 'x', 'y', 'width', 'height', 'rx', 'ry']);

function icon(name, size) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('mp-icon');
  if (size) {
    svg.style.width = size + 'px';
    svg.style.height = size + 'px';
  }
  const markup = ICON[name] || '';
  SVG_PRIM_RE.lastIndex = 0;
  let m;
  while ((m = SVG_PRIM_RE.exec(markup))) {
    const tag = m[1];
    if (!ALLOWED_SVG_TAGS.has(tag)) continue;
    const node = document.createElementNS(SVG_NS, tag);
    SVG_ATTR_RE.lastIndex = 0;
    let a;
    while ((a = SVG_ATTR_RE.exec(m[2]))) {
      if (ALLOWED_SVG_ATTRS.has(a[1])) node.setAttribute(a[1], a[2]);
    }
    svg.append(node);
  }
  return svg;
}

// Allowlisted local paths only. Reported OS string is never inserted as markup.
function systemIcon(os) {
  const s = String(os || '');
  const platform = /android/i.test(s)
    ? 'android'
    : /ios|ipad|macos|mac os|darwin|iphone|apple/i.test(s)
      ? 'apple'
      : /windows|^win(32|64|11|10)?\b/i.test(s)
        ? 'windows'
        : /linux|ubuntu|debian|fedora|arch|alpine|nixos|manjaro|opensuse|centos|rocky|freebsd/i.test(s)
          ? 'linux'
          : /\bnas\b|synology|qnap|truenas/i.test(s)
            ? 'nas'
            : /\bserver\b/i.test(s)
              ? 'server'
              : /\btablet\b/i.test(s)
                ? 'tablet'
                : /\bphone\b|\bmobile\b/i.test(s)
                  ? 'phone'
                  : /\blaptop\b|\bnotebook\b/i.test(s)
                    ? 'laptop'
                    : /\brouter\b|openwrt|arm64|riscv/i.test(s)
                      ? 'chip'
                      : 'device';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'system-icon ' + platform);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', OS_ICON[platform] || OS_ICON.device);
  path.setAttribute('fill-rule', 'evenodd');
  svg.append(path);
  return svg;
}

// ---------- Clipboard helper ----------
async function copyText(str, okMsg) {
  const val = String(str ?? '');
  if (!val) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(val);
    } else {
      throw new Error('fallback');
    }
  } catch (_) {
    try {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.append(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      ta.remove();
    } catch (__) {
      if (typeof toast === 'function') toast(mpText('複製失敗，請手動複製'), true);
      return false;
    }
  }
  if (typeof toast === 'function') toast(okMsg || mpText('已複製'));
  return true;
}

// ---------- Native theme bridge (Android system bars) ----------
const BG_HEX_RE = /^#[0-9a-f]{6}$/i;
function syncNativeTheme(isDark, bgHex) {
  if (!BG_HEX_RE.test(String(bgHex || ''))) return;
  try {
    window.MeshportNative?.setSystemTheme?.(!!isDark, String(bgHex));
  } catch (_) { /* ignore on desktop/web */ }
}

// ---------- visualViewport soft-keyboard hook ----------
(function initKeyboardHook() {
  let maxViewportH = window.innerHeight || 0;
  let lastWidth = window.innerWidth || 0;
  const mobileMQ = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null;
  function update() {
    if (!mobileMQ || !mobileMQ.matches) {
      document.body?.classList.remove('kb-open');
      maxViewportH = window.innerHeight || maxViewportH;
      return;
    }
    const w = window.innerWidth || 0;
    const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    if (Math.abs(w - lastWidth) > 80) {
      lastWidth = w;
      maxViewportH = Math.max(window.innerHeight || 0, vh);
    } else {
      maxViewportH = Math.max(maxViewportH, window.innerHeight || 0, vh);
    }
    const shrunk = maxViewportH - vh > 120;
    document.body?.classList.toggle('kb-open', shrunk);
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', update);
  }
  window.addEventListener('resize', update);
  document.addEventListener('focusout', () => setTimeout(update, 120));
})();

// ---------- Body scroll lock (ref-counted) ----------
let scrollLockCount = 0;
let savedBodyOverflow = '';
function lockBodyScroll() {
  if (scrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount++;
}
function unlockBodyScroll() {
  if (scrollLockCount <= 0) return;
  scrollLockCount--;
  if (scrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
  }
}

// ---------- Custom Dropdown Component (mpSelect) ----------
let activeSelect = null;
let selectSeq = 0;
const desktopMQ = window.matchMedia ? window.matchMedia('(min-width: 760.02px)') : { matches: true };

function closeActiveSelect(returnFocus) {
  if (activeSelect) activeSelect.close(returnFocus);
}

function mpSelect(opts) {
  const cfg = opts || {};
  const id = 'mp-sel-' + (++selectSeq);
  const listId = id + '-listbox';
  let items = Array.isArray(cfg.options) ? cfg.options.slice() : [];
  let currentValue = cfg.value !== undefined ? String(cfg.value) : (items[0] ? String(items[0].value) : '');
  let isOpen = false;
  let isDisabled = !!cfg.disabled;
  let portal = null;
  let scrim = null;
  let searchInput = null;
  let listEl = null;
  let filtered = [];
  let activeIdx = -1;
  let closeTimer = null;
  let typeahead = '';
  let typeaheadTimer = null;
  let dragStartY = 0;
  let dragDeltaY = 0;
  let dragging = false;
  let locked = false;

  const root = h('div', { class: 'mp-select' + (cfg.compact ? ' mp-select-compact' : '') + (cfg.className ? ' ' + cfg.className : '') });
  const labelSpan = h('span', { class: 'mp-select-value' });
  const chevron = icon('chevronDown', 16);
  chevron.classList.add('mp-select-chevron');
  const trigger = h('button', {
    type: 'button',
    id,
    class: 'mp-select-trigger',
    role: 'combobox',
    'aria-haspopup': 'listbox',
    'aria-expanded': 'false',
    'aria-controls': listId,
    'aria-label': cfg.ariaLabel || cfg.label || cfg.placeholder || 'Select',
    disabled: isDisabled,
  }, labelSpan, chevron);
  root.append(trigger);

  function selectedOption() {
    return items.find((o) => String(o.value) === String(currentValue));
  }
  function updateTrigger() {
    const sel = selectedOption();
    labelSpan.textContent = sel ? sel.label : (cfg.placeholder || '');
    labelSpan.classList.toggle('is-placeholder', !sel && !!cfg.placeholder);
    trigger.disabled = isDisabled;
    root.classList.toggle('is-disabled', isDisabled);
  }
  updateTrigger();

  function optionId(i) { return id + '-opt-' + i; }

  function setActiveIndex(i, scrollInto) {
    if (!listEl) return;
    if (!filtered.length) {
      activeIdx = -1;
      trigger.removeAttribute('aria-activedescendant');
      return;
    }
    activeIdx = Math.max(0, Math.min(filtered.length - 1, i));
    const nodes = listEl.querySelectorAll('.mp-select-option');
    nodes.forEach((n, idx) => n.classList.toggle('is-active', idx === activeIdx));
    const act = nodes[activeIdx];
    if (act) {
      trigger.setAttribute('aria-activedescendant', act.id);
      if (scrollInto) act.scrollIntoView({ block: 'nearest' });
    }
  }

  function renderOptions(query) {
    if (!listEl) return;
    const q = String(query || '').trim().toLowerCase();
    filtered = q
      ? items.filter((o) => (o.label + ' ' + (o.desc || '') + ' ' + o.value).toLowerCase().includes(q))
      : items.slice();
    if (!filtered.length) {
      listEl.replaceChildren(h('div', { class: 'mp-select-empty' }, typeof mpText === 'function' ? mpText('沒有符合的選項') : 'No matching options'));
      activeIdx = -1;
      trigger.removeAttribute('aria-activedescendant');
      return;
    }
    const selVal = String(currentValue);
    let selIdx = -1;
    const nodes = filtered.map((o, idx) => {
      const isSel = String(o.value) === selVal;
      if (isSel) selIdx = idx;
      const check = isSel ? icon('check', desktopMQ.matches ? 16 : 20) : h('span', { class: 'mp-select-check-spacer' });
      if (isSel) check.classList.add('mp-select-check');
      return h('div', {
        id: optionId(idx),
        class: 'mp-select-option' + (isSel ? ' is-selected' : '') + (o.disabled ? ' is-disabled' : ''),
        role: 'option',
        'aria-selected': isSel ? 'true' : 'false',
        'aria-disabled': o.disabled ? 'true' : 'false',
        'data-val': String(o.value),
        onpointerenter: () => { if (!o.disabled) setActiveIndex(idx, false); },
        onclick: (e) => {
          e.stopPropagation();
          if (o.disabled) return;
          selectValue(String(o.value));
        },
      },
      h('span', { class: 'mp-select-opt-text' },
        h('span', { class: 'mp-select-opt-label' }, o.label),
        o.desc ? h('span', { class: 'mp-select-opt-desc' }, o.desc) : null),
      check);
    });
    listEl.replaceChildren(...nodes);
    setActiveIndex(selIdx >= 0 ? selIdx : 0, true);
  }

  function selectValue(val) {
    const changed = String(val) !== String(currentValue);
    currentValue = String(val);
    updateTrigger();
    close(true);
    if (changed && typeof cfg.onChange === 'function') cfg.onChange(currentValue, selectedOption());
  }

  function positionPopover() {
    if (!portal || !desktopMQ.matches) return;
    const r = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const offset = 6;
    const minW = Math.max(r.width, 180);
    const maxW = Math.min(360, vw - margin * 2);
    portal.style.minWidth = minW + 'px';
    portal.style.maxWidth = maxW + 'px';

    const spaceBelow = vh - r.bottom - offset - margin;
    const spaceAbove = r.top - offset - margin;
    const flipAbove = spaceBelow < 200 && spaceAbove > spaceBelow;
    const availH = Math.max(120, Math.min(320, flipAbove ? spaceAbove : spaceBelow));
    portal.style.maxHeight = availH + 'px';
    portal.classList.toggle('is-above', flipAbove);

    const pw = Math.min(maxW, Math.max(minW, portal.offsetWidth || minW));
    let left = r.left;
    if (left + pw > vw - margin) left = vw - margin - pw;
    if (left < margin) left = margin;
    portal.style.left = Math.round(left) + 'px';

    if (flipAbove) {
      portal.style.top = 'auto';
      portal.style.bottom = Math.round(vh - r.top + offset) + 'px';
    } else {
      portal.style.bottom = 'auto';
      portal.style.top = Math.round(r.bottom + offset) + 'px';
    }
  }

  function onOutsideDown(e) {
    if (!isOpen) return;
    if (root.contains(e.target)) return;
    if (portal && portal.contains(e.target)) return;
    close(false);
  }

  function onKey(e) {
    if (!isOpen) return;
    const isTypingInSearch = searchInput && document.activeElement === searchInput;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === 'Tab') {
      close(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(activeIdx + 1, true);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(activeIdx - 1, true);
      return;
    }
    if (e.key === 'Home' && !isTypingInSearch) {
      e.preventDefault();
      setActiveIndex(0, true);
      return;
    }
    if (e.key === 'End' && !isTypingInSearch) {
      e.preventDefault();
      setActiveIndex(filtered.length - 1, true);
      return;
    }
    if (e.key === 'Enter' || (e.key === ' ' && !isTypingInSearch)) {
      e.preventDefault();
      if (activeIdx >= 0 && filtered[activeIdx] && !filtered[activeIdx].disabled) {
        selectValue(String(filtered[activeIdx].value));
      }
      return;
    }
    if (!isTypingInSearch && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      typeahead += e.key.toLowerCase();
      clearTimeout(typeaheadTimer);
      typeaheadTimer = setTimeout(() => { typeahead = ''; }, 500);
      const found = filtered.findIndex((o) => !o.disabled && String(o.label).toLowerCase().startsWith(typeahead));
      if (found >= 0) setActiveIndex(found, true);
    }
  }

  function onScrollOrResize(e) {
    if (!isOpen) return;
    if (desktopMQ.matches) {
      if (e.type === 'scroll' && portal && portal.contains(e.target)) return;
      positionPopover();
    }
  }

  function destroyPortal() {
    if (portal) { portal.remove(); portal = null; }
    if (scrim) { scrim.remove(); scrim = null; }
    searchInput = null;
    listEl = null;
    if (locked) { unlockBodyScroll(); locked = false; }
  }

  function close(returnFocus) {
    if (!isOpen) return;
    isOpen = false;
    if (activeSelect === controller) activeSelect = null;
    trigger.setAttribute('aria-expanded', 'false');
    root.classList.remove('is-open');
    document.removeEventListener('pointerdown', onOutsideDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onScrollOrResize);
    window.removeEventListener('scroll', onScrollOrResize, true);
    clearTimeout(closeTimer);
    if (portal) portal.classList.add('is-closing');
    if (scrim) scrim.classList.add('is-closing');
    const ms = desktopMQ.matches ? 95 : 185;
    closeTimer = setTimeout(destroyPortal, ms);
    if (returnFocus) {
      try { trigger.focus({ preventScroll: true }); } catch (_) { trigger.focus(); }
    }
  }

  function open() {
    if (isDisabled || isOpen) return;
    if (activeSelect && activeSelect !== controller) activeSelect.close(false);
    clearTimeout(closeTimer);
    destroyPortal();
    isOpen = true;
    activeSelect = controller;
    trigger.setAttribute('aria-expanded', 'true');
    root.classList.add('is-open');

    const isDesktop = desktopMQ.matches;
    const wantSearch = !!cfg.searchable || items.length >= 9;

    listEl = h('div', {
      id: listId,
      class: 'mp-select-list',
      role: 'listbox',
      'aria-label': cfg.label || cfg.ariaLabel || cfg.placeholder || 'Options',
    });

    if (wantSearch) {
      searchInput = h('input', {
        type: 'search',
        class: 'mp-select-search',
        placeholder: typeof mpText === 'function' ? mpText('搜尋…') : 'Search…',
        'aria-label': typeof mpText === 'function' ? mpText('搜尋選項') : 'Search options',
        oninput: () => renderOptions(searchInput.value),
      });
    }

    if (isDesktop) {
      portal = h('div', { class: 'mp-select-popover' }, searchInput, listEl);
      document.body.append(portal);
      renderOptions('');
      positionPopover();
      requestAnimationFrame(() => portal?.classList.add('is-open'));
      if (searchInput) setTimeout(() => searchInput?.focus(), 0);
    } else {
      scrim = h('div', {
        class: 'mp-select-scrim',
        onclick: () => close(true),
      });
      const handle = h('div', { class: 'mp-select-handle' });
      const titleText = cfg.label || cfg.ariaLabel || cfg.placeholder || (typeof mpText === 'function' ? mpText('請選擇') : 'Select');
      const header = h('div', { class: 'mp-select-sheet-head' },
        h('b', null, titleText),
        h('button', {
          type: 'button',
          class: 'icon-btn mp-select-close',
          'aria-label': typeof mpText === 'function' ? mpText('關閉') : 'Close',
          onclick: () => close(true),
        }, icon('x', 18)));
      portal = h('div', { class: 'mp-select-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': titleText },
        handle, header, searchInput, listEl);

      // Drag down > 80px to dismiss
      const onStart = (e) => {
        if (listEl && listEl.contains(e.target) && listEl.scrollTop > 0) return;
        const pt = e.touches ? e.touches[0] : e;
        dragStartY = pt.clientY;
        dragDeltaY = 0;
        dragging = true;
        portal.style.transition = 'none';
      };
      const onMove = (e) => {
        if (!dragging || !portal) return;
        const pt = e.touches ? e.touches[0] : e;
        dragDeltaY = Math.max(0, pt.clientY - dragStartY);
        if (dragDeltaY > 0) {
          portal.style.transform = 'translateY(' + dragDeltaY + 'px)';
          if (e.cancelable && dragDeltaY > 8) e.preventDefault();
        }
      };
      const onEnd = () => {
        if (!dragging || !portal) return;
        dragging = false;
        portal.style.transition = '';
        if (dragDeltaY > 80) {
          close(true);
        } else {
          portal.style.transform = '';
        }
      };
      handle.addEventListener('touchstart', onStart, { passive: true });
      header.addEventListener('touchstart', onStart, { passive: true });
      portal.addEventListener('touchmove', onMove, { passive: false });
      portal.addEventListener('touchend', onEnd);
      portal.addEventListener('touchcancel', onEnd);

      document.body.append(scrim, portal);
      lockBodyScroll();
      locked = true;
      renderOptions('');
      requestAnimationFrame(() => {
        scrim?.classList.add('is-open');
        portal?.classList.add('is-open');
      });
    }

    document.addEventListener('pointerdown', onOutsideDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
  }

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    if (isOpen) close(true);
    else open();
  });
  trigger.addEventListener('keydown', (e) => {
    if (isOpen) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });

  const controller = { close, open, isOpen: () => isOpen };

  Object.defineProperty(root, 'value', {
    get: () => currentValue,
    set: (v) => { currentValue = String(v ?? ''); updateTrigger(); },
  });
  Object.defineProperty(root, 'disabled', {
    get: () => isDisabled,
    set: (v) => { isDisabled = !!v; if (isDisabled && isOpen) close(false); updateTrigger(); },
  });
  root.setOptions = (next) => {
    items = Array.isArray(next) ? next.slice() : [];
    updateTrigger();
    if (isOpen) renderOptions(searchInput ? searchInput.value : '');
  };
  root.focus = () => trigger.focus();
  root.open = open;
  root.close = close;
  root.isOpen = () => isOpen;
  return root;
}

// ---------- Android Back Stack Manager ----------
// Returns 'handled' if a transient UI surface was closed, or 'exit' at root tab.
window.MeshportBack = function () {
  if (activeSelect) {
    activeSelect.close(true);
    return 'handled';
  }
  const openDialogs = [...document.querySelectorAll('dialog[open]')];
  if (openDialogs.length) {
    const top = openDialogs[openDialogs.length - 1];
    const cancelEv = new Event('cancel', { cancelable: true });
    top.dispatchEvent(cancelEv);
    if (top.open && !cancelEv.defaultPrevented) {
      top.close();
      top.remove();
    }
    return 'handled';
  }
  if (typeof appearance !== 'undefined' && typeof appearance.isOpen === 'function' && appearance.isOpen()) {
    appearance.close(false);
    return 'handled';
  }
  if (typeof window.mpBackHook === 'function' && window.mpBackHook() === true) {
    return 'handled';
  }
  return 'exit';
};

// Expose safely on window for any consumer
window.closeActiveSelect = closeActiveSelect;
