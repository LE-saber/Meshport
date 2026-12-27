/* Appearance theme engine & editor panel.
 * Uses full-phrase mpText() keys (no regex word substitution), Lattice Gate teal
 * default light/dark palettes, --shade (never overriding --shadow), native theme sync,
 * and safe DOM construction via h(). */
'use strict';
const appearance = (() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const wallSVG = () => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'wall');
    svg.setAttribute('viewBox', '0 0 1180 760');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    const defs = document.createElementNS(SVG_NS, 'defs');
    const g1 = document.createElementNS(SVG_NS, 'linearGradient');
    g1.setAttribute('id', 'mp-wall-o');
    g1.setAttribute('x1', '0'); g1.setAttribute('x2', '.8'); g1.setAttribute('y2', '1');
    [['0', '#ffffff', '.08'], ['.42', '#13929a', '.26'], ['.82', '#0b3f56', '.22'], ['1', '#5cd6d0', '.2']].forEach(([off, col, op]) => {
      const st = document.createElementNS(SVG_NS, 'stop');
      st.setAttribute('offset', off); st.setAttribute('stop-color', col); st.setAttribute('stop-opacity', op);
      g1.append(st);
    });
    const g2 = document.createElementNS(SVG_NS, 'linearGradient');
    g2.setAttribute('id', 'mp-wall-w');
    g2.setAttribute('x2', '1'); g2.setAttribute('y2', '.45');
    [['0', '#5cd6d0', '.22'], ['.48', '#ffffff', '.45'], ['.8', '#0e7c86', '.2'], ['1', '#ffffff', '.1']].forEach(([off, col, op]) => {
      const st = document.createElementNS(SVG_NS, 'stop');
      st.setAttribute('offset', off); st.setAttribute('stop-color', col); st.setAttribute('stop-opacity', op);
      g2.append(st);
    });
    defs.append(g1, g2);
    svg.append(defs);
    const shapes = [
      ['M-180 430C330 1040 775 240 1280 360L1250 780H-180', 'url(#mp-wall-o)', '.5'],
      ['M-110 714C460 906 862 695 1144 -60L1300 205C1080 732 477 550 -110 914Z', 'url(#mp-wall-w)', '.48'],
      ['M-100 716C615 980 495 407 1290 576L1290 820H-100', 'url(#mp-wall-o)', '.38'],
      ['M-200 558C120 796 650 753 1260 660L1250 850H-200', 'url(#mp-wall-w)', '.36'],
    ];
    for (const [d, fill, op] of shapes) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d); p.setAttribute('fill', fill); p.setAttribute('opacity', op);
      svg.append(p);
    }
    return svg;
  };

  const bg = document.createElement('div');
  bg.className = 'backdrop';
  bg.append(wallSVG());
  document.body.prepend(bg);

  const tokens =
    'base surface ink accent panel hover selected muted border success danger shade on focus'.split(' ');
  const labelKeys = [
    '基礎背景', '表面', '文字', '強調色', '面板', '懸停表面', '選中表面',
    '次要文字', '分隔線', '線上狀態', '危險操作', '陰影色', '按鈕文字', '焦點邊框',
  ];
  const presets = [
    [
      '潮汐青（淺色）',
      '霧白與晶格青',
      'f4f7f8 ffffff 0f1b22 0e7c86 ffffff edf3f4 ddf1f1 55646f dde4e8 087d65 c2303a 0f1b22 ffffff 0e7c86',
    ],
    [
      '潮汐青（深色）',
      '深海岩與亮青',
      '0b1216 121c22 e8f0f2 5cd6d0 18252c 20313a 17434a 9baab3 26353d 4fd1a5 ff8a8f 000000 06262b 5cd6d0',
    ],
    [
      '黑曜石',
      '深啞光黑',
      '0c0c0c 181818 f2f2f2 f5f5f5 121212 222222 282828 bbbbbb 333333 6edebd ff838b 000000 121212 dddddd',
    ],
    [
      '暖白紙',
      '暖調紙白色',
      'f7f5f0 fffefb 24221e 554530 f3efe7 e9e5dc fffdf8 6d6359 d7d0c5 14785b b53528 504730 ffffff 836241',
    ],
    [
      'VODKA',
      '深炭色與亮橙',
      '0d0c0b 1b1918 fff8f3 ff801e 201d1b 332922 39271a c5b8ae 413833 60daba ff827c 000000 211105 ff9955',
    ],
    [
      'Vice',
      '午夜梅紫與晚霞粉',
      '0c0915 20152e fbf1ff ff64a5 1b1026 352342 422849 c9b3d5 4a3455 67e4cc ff8d93 090213 260e22 f78dbf',
    ],
    [
      '海洋',
      '深海藍與霓虹青',
      '05121e 102939 e7fbff 24e1d1 0a1e2d 183c50 144354 a1c2d2 254758 63efb7 ff8d92 010910 032425 6ff6ef',
    ],
    [
      '萊昂尼達',
      '熱帶暮色與琥珀金',
      '160e12 2b1c20 fff7ed ff9843 221518 452928 4b3127 d5b6ac 553730 7be4be ff9085 11080b 291109 ffb770',
    ],
  ].map(([name, desc, s]) => ({ name, desc, colors: s.split(' ').map((x) => '#' + x) }));

  const walls = {
    tide: ['潮汐背景', ''],
    base: ['跟隨配色', ''],
    black: ['純黑', '#000000'],
    white: ['純白', '#ffffff'],
    grey: ['中灰', '#888888'],
    charcoal: ['灰黑', '#24262a'],
    silver: ['淺灰', '#e3e6eb'],
    slate: ['深灰', '#46484e'],
    custom: ['自訂', '#0e7c86'],
  };
  const hex = /^#[0-9a-f]{6}$/i;
  const isDarkPref = () => {
    const t = typeof S !== 'undefined' && S.state?.settings?.theme;
    return t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme:dark)').matches);
  };
  const initial = (dark) => ({
    colors: [...presets[dark ? 1 : 0].colors],
    bg: 'tide',
    custom: '#0e7c86',
    photo: '',
    large: false,
    font: '',
  });
  let theme = initial(false);
  let before = null;
  let openerEl = null;
  let tab = 'palette';
  let imageJob = 0;
  let saved = false;

  const ed = document.createElement('div');
  ed.id = 'editor';
  ed.hidden = true;
  ed.setAttribute('role', 'dialog');
  ed.setAttribute('aria-modal', 'true');
  ed.setAttribute('aria-label', 'Appearance');
  document.body.append(ed);

  function brightness(col) {
    if (!hex.test(col)) return 0.5;
    const [r, g, b] = col
      .slice(1)
      .match(/../g)
      .map((x) => parseInt(x, 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrast(a, b) {
    const x = brightness(a) + 0.05;
    const y = brightness(b) + 0.05;
    return Math.max(x, y) / Math.min(x, y);
  }
  function readable(col) {
    return brightness(col) > 0.179 ? '#0f1b22' : '#ffffff';
  }
  function bgColor(k) {
    if (k === 'tide' || k === 'base') return theme.colors[0];
    if (k === 'custom') return theme.custom;
    return walls[k]?.[1] || theme.colors[0];
  }
  function followSystem() {
    theme.colors = [...presets[isDarkPref() ? 1 : 0].colors];
  }
  async function load() {
    try {
      const s = await api('GET', '/local/appearance');
      if (!ed.hidden) return;
      if (
        s &&
        Array.isArray(s.colors) &&
        s.colors.length === 14 &&
        s.colors.every((x) => typeof x === 'string' && hex.test(x)) &&
        hex.test(s.custom) &&
        typeof s.photo === 'string' &&
        (!s.photo || /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(s.photo)) &&
        (Object.prototype.hasOwnProperty.call(walls, s.bg) || (s.bg === 'photo' && s.photo))
      ) {
        theme = s;
        saved = true;
      }
    } catch { /* ignore */ }
    if (!saved) followSystem();
    apply();
  }
  matchMedia('(prefers-color-scheme:dark)').addEventListener?.('change', () => {
    if (!saved && ed.hidden) {
      followSystem();
      apply();
    }
  });

  function apply() {
    const stage = document.body;
    const c = theme.colors;
    const isDark = brightness(c[1]) < 0.18;
    stage.classList.toggle('large', !!theme.large);
    stage.classList.toggle('deng', theme.font === 'deng');
    stage.style.colorScheme = isDark ? 'dark' : 'light';
    const selectedText = contrast(c[6], c[2]) >= 4.5 ? c[2] : readable(c[6]);
    for (const el of [stage, ed]) {
      tokens.forEach((t, j) => el.style.setProperty('--' + t, c[j]));
      el.style.setProperty('--popover', isDark ? '#18252C' : c[1]);
      el.style.setProperty('--selected-text', selectedText);
      el.style.setProperty('--bubble-out', c[3]);
      el.style.setProperty('--bubble-out-ink', c[12]);
      el.style.setProperty('--control-border', contrast(c[7], c[1]) >= 3 ? c[7] : c[8]);
    }
    // Keep the editor legible even if user sets matching text & surface colors.
    if (contrast(c[0], c[2]) < 3 || contrast(c[1], c[2]) < 3) {
      const fb = presets[isDark ? 1 : 0].colors;
      tokens.forEach((t, j) => ed.style.setProperty('--' + t, fb[j]));
    }
    stage.dataset.bg = theme.bg;
    const wallBg = bgColor(theme.bg);
    stage.style.setProperty(
      '--wallpaper',
      theme.bg === 'photo' ? `url("${theme.photo}")` : `linear-gradient(${wallBg},${wallBg})`,
    );
    stage.style.setProperty('--outside', contrast(c[2], wallBg) >= 4.5 ? c[2] : readable(wallBg));
    ed.querySelectorAll('[data-preset]').forEach((b) => {
      const on = presets[b.dataset.preset].colors.join() === c.join();
      b.setAttribute('aria-pressed', String(on));
      const sv = b.querySelector('svg');
      if (sv) sv.style.display = on ? '' : 'none';
    });
    ed.querySelectorAll('[data-wall]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.wall === theme.bg));
    });
    if (typeof syncNativeTheme === 'function') {
      syncNativeTheme(isDark, c[0]);
    }
  }

  function colorField(j) {
    const name = j === 'custom' ? mpText('自訂背景') : mpText(labelKeys[j]);
    const val = j === 'custom' ? theme.custom : theme.colors[j];
    const colorIn = h('input', { type: 'color', 'data-idx': String(j), 'aria-label': name, value: val });
    const textIn = h('input', {
      type: 'text',
      'data-idx': String(j),
      'aria-label': name + ' HEX',
      value: val,
      maxlength: 7,
      spellcheck: 'false',
    });
    return h('div', { class: 'field' }, h('span', null, name), h('div', { class: 'pair' }, colorIn, textIn));
  }

  function paletteView() {
    const frag = document.createDocumentFragment();
    const isWin = typeof S !== 'undefined' && S.state?.platform === 'windows';
    frag.append(h('h4', null, mpText('字型與字號')));
    const typoGrid = h('div', { class: 'grid' });
    if (isWin) {
      typoGrid.append(
        h('button', { type: 'button', class: 'choice', 'data-cmd': 'font' },
          h('span', null, theme.font === 'deng' ? mpText('等線') : mpText('系統預設')),
          icon('refresh', 16)));
    }
    typoGrid.append(
      h('button', { type: 'button', class: 'choice', 'data-cmd': 'size' },
        h('span', null, theme.large ? mpText('大字') : mpText('標準')),
        icon('refresh', 16)));
    frag.append(typoGrid);

    frag.append(h('h4', null, mpText('配色預設')));
    presets.forEach(({ name, desc, colors: c }, j) => {
      const ck = icon('check', 18);
      frag.append(h('button', { type: 'button', class: 'choice', 'data-preset': String(j) },
        h('span', { class: 'swatch', style: `background:linear-gradient(90deg,${c[0]} 33%,${c[1]} 33% 66%,${c[3]} 66%)` }),
        h('span', null, h('strong', null, mpText(name)), h('small', null, mpText(desc))),
        ck));
    });

    frag.append(h('h4', null, mpText('快速配色')));
    const quick = h('div', { class: 'grid' });
    [0, 1, 2, 3].forEach((j) => quick.append(colorField(j)));
    frag.append(quick);

    const allDetails = h('details', null, h('summary', null, mpText('全部 14 項 CSS 顏色')));
    tokens.forEach((_, j) => allDetails.append(colorField(j)));
    frag.append(allDetails);

    frag.append(h('button', { type: 'button', class: 'copy', 'data-cmd': 'copy' },
      icon('copy', 16), mpText('複製 CSS 顏色值')));
    return frag;
  }

  function wallpaperView() {
    const frag = document.createDocumentFragment();
    frag.append(h('h4', null, mpText('背景選擇')));
    const tiles = h('div', { class: 'tiles' });
    for (const [k, [name]] of Object.entries(walls)) {
      const sample = h('span', { class: 'sample', style: `background:${bgColor(k)}` }, k === 'tide' ? wallSVG() : null);
      tiles.append(h('button', { type: 'button', class: 'tile', 'data-wall': k }, sample, mpText(name)));
    }
    frag.append(tiles);
    frag.append(h('h4', null, mpText('純色背景')));
    frag.append(colorField('custom'));
    frag.append(h('h4', null, mpText('本地圖片')));
    const uploadIn = h('input', { type: 'file', hidden: true, id: 'uploadPhoto', accept: 'image/jpeg,image/png,image/webp' });
    frag.append(uploadIn);
    frag.append(h('button', { type: 'button', class: 'upload', 'data-cmd': 'upload' },
      icon('plus', 18), mpText('選擇背景圖片')));
    frag.append(h('p', { class: 'hint' }, mpText('支援 JPG、PNG、WebP，最大 15 MB。圖片居中裁切，僅儲存在這台裝置。')));
    if (theme.photo) {
      frag.append(
        h('button', { type: 'button', class: 'choice', 'data-wall': 'photo' },
          h('img', { class: 'photoBox', alt: mpText('我的圖片'), src: theme.photo }),
          icon('check', 18)),
        h('button', { type: 'button', class: 'remove', 'data-cmd': 'remove' }, mpText('移除圖片')));
    }
    return frag;
  }

  function drawEditor(keep = false, focusSelector = null) {
    const prevBody = $('#bodyEdit');
    const y = prevBody ? prevBody.scrollTop : 0;
    const expanded = ed.querySelector('details')?.open;

    const head = h('div', { class: 'cap' },
      h('b', null, icon('palette', 18), mpText('外觀編輯器')),
      h('button', { type: 'button', 'aria-label': mpText('取消'), 'data-cmd': 'cancel' }, icon('x', 18)));
    const sw = h('div', { class: 'switch' },
      h('button', { type: 'button', 'data-cmd': 'palette', class: tab === 'palette' ? 'active' : '' }, mpText('介面配色')),
      h('button', { type: 'button', 'data-cmd': 'wallpaper', class: tab === 'wallpaper' ? 'active' : '' }, mpText('背景')));
    const body = h('div', { id: 'bodyEdit' }, tab === 'palette' ? paletteView() : wallpaperView());
    const notice = h('div', { class: 'notice', role: 'status' });
    const actions = h('div', { class: 'actions' },
      h('button', { type: 'button', 'data-cmd': 'default' }, tab === 'palette' ? mpText('恢復預設配色') : mpText('恢復預設背景')),
      h('button', { type: 'button', class: 'save', 'data-cmd': 'save' }, icon('check', 16), mpText('儲存外觀')));

    ed.replaceChildren(head, sw, body, notice, actions);
    if (keep && expanded && ed.querySelector('details')) ed.querySelector('details').open = true;
    body.scrollTop = keep ? y : 0;
    apply();
    if (focusSelector) {
      const fEl = ed.querySelector(focusSelector);
      if (fEl) { try { fEl.focus({ preventScroll: true }); } catch (_) { } }
    }
  }

  function openEditor() {
    if (ed.hidden) {
      before = JSON.stringify(theme);
      openerEl = document.activeElement;
    }
    if (typeof closeKeyView === 'function') closeKeyView();
    if (typeof closeActiveSelect === 'function') closeActiveSelect(false);
    ed.hidden = false;
    ed.setAttribute('aria-label', mpText('外觀編輯器'));
    const appEl = $('#app');
    const setupEl = $('#setup');
    if (appEl) appEl.inert = true;
    if (setupEl) setupEl.inert = true;
    document.body.classList.add('editing');
    drawEditor(false, '[data-cmd="cancel"]');
  }

  async function closeEditor(save) {
    if (ed.hidden) return;
    imageJob++;
    if (!save) {
      if (before) theme = JSON.parse(before);
    } else {
      try {
        await api('PUT', '/local/appearance', theme);
        saved = true;
      } catch {
        themeNotice(mpText('無法儲存，請檢查裝置儲存空間或更換較小的圖片。'));
        return;
      }
    }
    ed.hidden = true;
    const appEl = $('#app');
    const setupEl = $('#setup');
    if (appEl) appEl.inert = false;
    if (setupEl) setupEl.inert = false;
    ed.replaceChildren();
    document.body.classList.remove('editing');
    apply();
    if (save && typeof render === 'function' && typeof S !== 'undefined' && S.view === 'settings') render();
    if (openerEl && typeof openerEl.focus === 'function' && openerEl.isConnected) {
      try { openerEl.focus({ preventScroll: true }); } catch (_) { }
    }
    openerEl = null;
  }

  function themeNotice(s) {
    const n = ed.querySelector('.notice');
    if (n) n.textContent = s || '';
  }

  ed.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const { cmd, preset, wall: w } = b.dataset;
    if (preset !== undefined) {
      theme.colors = [...presets[preset].colors];
      drawEditor(true, `[data-preset="${preset}"]`);
      return;
    }
    if (w) {
      theme.bg = w;
      apply();
      return;
    }
    if (cmd === 'font' || cmd === 'size') {
      if (cmd === 'font') theme.font = theme.font ? '' : 'deng';
      else theme.large = !theme.large;
      drawEditor(true, `[data-cmd="${cmd}"]`);
      return;
    }
    if (cmd === 'save' || cmd === 'cancel') return closeEditor(cmd === 'save');
    if (cmd === 'upload') return $('#uploadPhoto')?.click();
    if (cmd === 'copy') {
      const s = ':root {\n' + tokens.map((t, j) => `  --${t}: ${theme.colors[j]};`).join('\n') + '\n}';
      const ok = await copyText(s, mpText('已複製 14 項顏色值。'));
      if (!ed.hidden) themeNotice(ok ? mpText('已複製 14 項顏色值。') : mpText('請手動複製顏色值。'));
      return;
    }
    if (cmd === 'default') {
      if (tab === 'palette') theme.colors = initial(isDarkPref()).colors;
      else theme.bg = 'tide';
      drawEditor(true, '[data-cmd="default"]');
      return;
    }
    if (cmd === 'remove') {
      theme.photo = '';
      if (theme.bg === 'photo') theme.bg = 'tide';
      drawEditor(true);
      return;
    }
    if (cmd === 'palette' || cmd === 'wallpaper') {
      tab = cmd;
      drawEditor(false, `[data-cmd="${cmd}"]`);
    }
  });

  ed.addEventListener('input', (e) => {
    const el = e.target;
    const j = el.dataset.idx;
    if (j === undefined) return;
    let val = el.value.trim();
    if (!val.startsWith('#')) val = '#' + val;
    if (!hex.test(val)) {
      // Do not spam error mid-typing; only flag when full 7-char string is invalid
      if (val.length >= 7) {
        el.setAttribute('aria-invalid', 'true');
        themeNotice(mpText('無效顏色'));
      }
      return;
    }
    el.removeAttribute('aria-invalid');
    if (j === 'custom') {
      theme.custom = val;
      theme.bg = 'custom';
      const samp = ed.querySelector('[data-wall="custom"] .sample');
      if (samp) samp.style.background = val;
    } else {
      theme.colors[j] = val;
    }
    ed.querySelectorAll(`[data-idx="${j}"]`).forEach((x) => {
      if (x !== el) x.value = val;
    });
    apply();
    themeNotice(
      contrast(theme.colors[1], theme.colors[2]) < 4.5 ? mpText('文字和表面對比度較低，建議調整顏色。') : '',
    );
  });

  ed.addEventListener('focusout', (e) => {
    const el = e.target;
    const j = el.dataset.idx;
    if (j === undefined || el.type !== 'text') return;
    let val = el.value.trim();
    if (!val.startsWith('#')) val = '#' + val;
    if (!hex.test(val)) {
      el.value = j === 'custom' ? theme.custom : theme.colors[j];
      el.removeAttribute('aria-invalid');
      themeNotice('');
    }
  });

  ed.addEventListener('change', async (e) => {
    if (e.target.id !== 'uploadPhoto') return;
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 15 * 1024 * 1024) {
      return themeNotice(mpText('請選擇 15 MB 以內的 JPG、PNG 或 WebP 圖片。'));
    }
    const job = ++imageJob;
    try {
      const img = await createImageBitmap(file);
      if (job !== imageJob) { img.close(); return; }
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1920 / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = theme.colors[0];
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.close();
      let data = canvas.toDataURL('image/jpeg', 0.88);
      if (data.length > 1950000) data = canvas.toDataURL('image/jpeg', 0.68);
      theme.photo = data;
      theme.bg = 'photo';
      drawEditor(true);
      const b = $('#bodyEdit');
      if (b) b.scrollTop = b.scrollHeight;
    } catch {
      if (job === imageJob) themeNotice(mpText('圖片無法讀取，請嘗試其他圖片。'));
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !ed.hidden) {
      e.stopImmediatePropagation();
      closeEditor(false);
    }
  }, true);

  async function resetPalette(mode) {
    if (mode === 'light' || mode === 'dark') {
      theme.colors = [...presets[mode === 'dark' ? 1 : 0].colors];
    } else {
      followSystem();
    }
    apply();
    try {
      await api('PUT', '/local/appearance', theme);
      saved = true;
    } catch { /* ignore */ }
  }

  return {
    load,
    open: openEditor,
    close: closeEditor,
    isOpen: () => !ed.hidden,
    isCustom: () => saved,
    resetPalette,
    apply,
    text: (s) => mpText(s),
  };
})();
