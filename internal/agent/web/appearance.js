'use strict';
const appearance = (() => {
  const words = {
    基础背景: ['Base', '基礎背景'],
    表面: ['Surface', '表面'],
    文字: ['Text', '文字'],
    强调色: ['Accent', '強調色'],
    面板: ['Panel', '面板'],
    悬停表面: ['Hover', '懸停表面'],
    选中表面: ['Selection', '選中表面'],
    次要文字: ['Secondary text', '次要文字'],
    分隔线: ['Divider', '分隔線'],
    在线状态: ['Online', '線上狀態'],
    危险操作: ['Danger', '危險操作'],
    阴影: ['Shadow', '陰影'],
    按钮文字: ['Button text', '按鈕文字'],
    焦点边框: ['Focus', '焦點邊框'],
    潮汐玻璃: ['Tidal glass', '潮汐玻璃'],
    雾白与海蓝: ['Mist and sea blue', '霧白與海藍'],
    深炭色与亮橙: ['Charcoal and orange', '深炭色與亮橙'],
    黑曜石: ['Obsidian', '黑曜石'],
    深哑光黑: ['Matte black', '深啞光黑'],
    暖白纸: ['Warm paper', '暖白紙'],
    暖调纸白色: ['Warm ivory', '暖調紙白色'],
    午夜梅紫与晚霞粉: ['Midnight plum and pink', '午夜梅紫與晚霞粉'],
    海洋: ['Ocean', '海洋'],
    深海蓝与霓虹青: ['Deep blue and neon teal', '深海藍與霓虹青'],
    莱昂尼达: ['Leonidas', '萊昂尼達'],
    热带暮色与琥珀金: ['Amber at dusk', '熱帶暮色與琥珀金'],
    跟随配色: ['Theme base', '跟隨配色'],
    纯黑: ['Black', '純黑'],
    纯白: ['White', '純白'],
    中灰: ['Gray', '中灰'],
    灰黑: ['Charcoal', '灰黑'],
    浅灰: ['Light gray', '淺灰'],
    深灰: ['Dark gray', '深灰'],
    自定义: ['Custom', '自定義'],
    自定义背景: ['Custom color', '自定義背景'],
    配色预设: ['Presets', '配色預設'],
    快速配色: ['Quick colors', '快速配色'],
    全部: ['All', '全部'],
    项: ['', '項'],
    颜色: ['colors', '顏色'],
    复制: ['Copy', '複製'],
    颜色值: ['values', '顏色值'],
    背景选择: ['Wallpaper', '背景選擇'],
    纯色背景: ['Solid color', '純色背景'],
    本地图片: ['Local photo', '本地圖片'],
    选择背景图片: ['Choose image', '選擇背景圖片'],
    支持: ['Supports', '支援'],
    最大: ['up to', '最大'],
    图片居中裁剪: ['Center cropped', '圖片居中裁剪'],
    仅保存在此设备: ['stored on this device only', '僅儲存在此裝置'],
    我的图片: ['My image', '我的圖片'],
    移除图片: ['Remove image', '移除圖片'],
    外观编辑器: ['Appearance', '外觀編輯器'],
    取消: ['Cancel', '取消'],
    界面配色: ['Colors', '介面配色'],
    背景: ['Background', '背景'],
    恢复默认配色: ['Reset colors', '恢復預設配色'],
    恢复默认背景: ['Reset background', '恢復預設背景'],
    保存外观: ['Save', '儲存外觀'],
    无法保存: ['Save failed', '無法儲存'],
    请检查设备存储空间或更换较小的图片: [
      'Check storage or use a smaller image',
      '請檢查裝置儲存空間或更換較小的圖片',
    ],
    已复制: ['Copied', '已複製'],
    项颜色值: ['colors', '項顏色值'],
    请手动复制颜色值: ['Copy the values manually', '請手動複製顏色值'],
    文字和表面对比度较低: ['Low contrast', '文字和表面對比度較低'],
    建议调整颜色: ['adjust text or surface color', '建議調整顏色'],
    请选择: ['Choose', '請選擇'],
    以内的: ['or smaller', '以內的'],
    或: ['or', '或'],
    图片: ['images', '圖片'],
    图片无法读取: ['Image could not be read', '圖片無法讀取'],
    请尝试其他图片: ['try a different image', '請嘗試其他圖片'],
    字体与字号: ['Typography', '字型與字號'],
    系统默认: ['System', '系統預設'],
    等线: ['DengXian', '等線'],
    标准: ['Standard', '標準'],
    大字: ['Large', '大字'],
    外观: ['Appearance', '外觀'],
    我的设备: ['My devices', '我的裝置'],
    其他设备: ['Other devices', '其他裝置'],
    搜索设备: ['Search devices', '搜尋裝置'],
    发送文件: ['Send file', '傳送檔案'],
    设备详情: ['Device details', '裝置詳情'],
    更多操作: ['More actions', '更多操作'],
    没有匹配的设备: ['No matching devices', '沒有匹配的裝置'],
    配色与背景: ['Colors and wallpaper', '配色與背景'],
    连接已关闭: ['Connection closed', '連線已關閉'],
    自动: ['Auto', '自動'],
    跟随系统: ['Follow system', '跟隨系統'],
    无效颜色: ['Invalid color', '無效顏色'],
  };
  // Only local UI literals go through this lookup. Never translate names, IDs or file data.
  function text(s) {
    const lang = mpLanguage();
    if (lang === 'zh-CN') return s;
    return s.replace(/[\u3400-\u9fff]+/g, (k) => words[k]?.[lang === 'en' ? 0 : 1] ?? k);
  }
  const i = (k, n = 20) => {
    const el = icon(k === 'close' ? 'x' : k === 'doc' ? 'file' : k);
    el.style.width = el.style.height = n + 'px';
    return el.outerHTML;
  };
  const wall = `<svg class="wall" viewBox="0 0 1180 760" preserveAspectRatio="xMidYMid slice"><defs>
<linearGradient id="o" x1="0" x2=".8" y2="1"><stop stop-color="#ffffff" stop-opacity=".1"/><stop offset=".42" stop-color="#52bfff" stop-opacity=".52"/><stop offset=".82" stop-color="#aca2ff" stop-opacity=".62"/><stop offset="1" stop-color="#fff" stop-opacity=".7"/></linearGradient>
<linearGradient id="w" x2="1" y2=".45"><stop stop-color="#4acfde" stop-opacity=".3"/><stop offset=".48" stop-color="#fafaff" stop-opacity=".9"/><stop offset=".8" stop-color="#88bcff" stop-opacity=".55"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>
<path d="M-180 430C330 1040 775 240 1280 360L1250 780H-180" fill="url(#o)" stroke="white" stroke-opacity=".8" stroke-width="2"/>
<path d="M-110 714C460 906 862 695 1144 -60L1300 205C1080 732 477 550 -110 914Z" fill="url(#w)" stroke="#fff" stroke-opacity=".84" stroke-width="2"/>
<path d="M-100 716C615 980 495 407 1290 576L1290 820H-100" fill="url(#o)" stroke="white" stroke-opacity=".83"/>
<path d="M-200 558C120 796 650 753 1260 660L1250 850H-200" fill="url(#w)" opacity=".54"/></svg>`;

  const bg = document.createElement('div');
  bg.className = 'backdrop';
  bg.innerHTML = wall;
  document.body.prepend(bg);

  const tokens =
    'base surface ink accent panel hover selected muted border success danger shadow on focus'.split(' ');
  const labels =
    '基础背景 表面 文字 强调色 面板 悬停表面 选中表面 次要文字 分隔线 在线状态 危险操作 阴影 按钮文字 焦点边框'.split(
      ' ',
    );
  const presets = [
    [
      '潮汐玻璃',
      '雾白与海蓝',
      'edf5ff ffffff 142943 245eea f9fbfd e6effa ffffff 526681 dfe9f2 087d65 b4233c 234978 ffffff 245eea',
    ],
    [
      'VODKA',
      '深炭色与亮橙',
      '0d0c0b 1b1918 fff8f3 ff801e 201d1b 332922 39271a c5b8ae 413833 60daba ff827c 000000 211105 ff9955',
    ],
    [
      '黑曜石',
      '深哑光黑',
      '0c0c0c 181818 f2f2f2 f5f5f5 121212 222222 282828 bbbbbb 333333 6edebd ff838b 000000 121212 dddddd',
    ],
    [
      '暖白纸',
      '暖调纸白色',
      'f7f5f0 fffefb 24221e 554530 f3efe7 e9e5dc fffdf8 6d6359 d7d0c5 14785b b53528 504730 ffffff 836241',
    ],
    [
      'Vice',
      '午夜梅紫与晚霞粉',
      '0c0915 20152e fbf1ff ff64a5 1b1026 352342 422849 c9b3d5 4a3455 67e4cc ff8d93 090213 260e22 f78dbf',
    ],
    [
      '海洋',
      '深海蓝与霓虹青',
      '05121e 102939 e7fbff 24e1d1 0a1e2d 183c50 144354 a1c2d2 254758 63efb7 ff8d92 010910 032425 6ff6ef',
    ],
    [
      '莱昂尼达',
      '热带暮色与琥珀金',
      '160e12 2b1c20 fff7ed ff9843 221518 452928 4b3127 d5b6ac 553730 7be4be ff9085 11080b 291109 ffb770',
    ],
  ].map(([name, desc, s]) => ({ name, desc, colors: s.split(' ').map((x) => '#' + x) }));
  const walls = {
    tide: ['潮汐玻璃', '#b4d6ff'],
    base: ['跟随配色', ''],
    black: ['纯黑', '#000000'],
    white: ['纯白', '#ffffff'],
    grey: ['中灰', '#888888'],
    charcoal: ['灰黑', '#24262a'],
    silver: ['浅灰', '#e3e6eb'],
    slate: ['深灰', '#46484e'],
    custom: ['自定义', '#617ea1'],
  };
  const hex = /^#[0-9a-f]{6}$/i;
  const initial = () => ({
    colors: [...presets[0].colors],
    bg: 'tide',
    custom: '#617ea1',
    photo: '',
    large: false,
    font: '',
  });
  let theme = initial(),
    before,
    tab = 'palette',
    imageJob = 0;
  let saved = false;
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
    } catch {}
    if (!saved) followSystem();
    apply();
  }
  function followSystem() {
    const t = S.state?.settings.theme;
    const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme:dark)').matches);
    theme.colors = [...presets[dark ? 2 : 0].colors];
  }
  matchMedia('(prefers-color-scheme:dark)').addEventListener?.('change', () => {
    if (!saved && ed.hidden) {
      followSystem();
      apply();
    }
  });
  const ed = document.createElement('div');
  ed.id = 'editor';
  ed.hidden = true;
  ed.setAttribute('role', 'dialog');
  document.body.append(ed);
  function brightness(h) {
    let [r, g, b] = h
      .slice(1)
      .match(/../g)
      .map((x) => parseInt(x, 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrast(a, b) {
    let x = brightness(a) + 0.05,
      y = brightness(b) + 0.05;
    return Math.max(x, y) / Math.min(x, y);
  }
  function readable(h) {
    return brightness(h) > 0.179 ? '#0c1624' : '#ffffff';
  }
  function bgColor(k) {
    return k === 'base' ? theme.colors[0] : k === 'custom' ? theme.custom : walls[k]?.[1] || theme.colors[0];
  }
  function apply() {
    const stage = document.body,
      c = theme.colors;
    stage.classList.toggle('large', !!theme.large);
    stage.classList.toggle('deng', theme.font === 'deng');
    stage.style.colorScheme = brightness(c[1]) < 0.18 ? 'dark' : 'light';
    for (let el of [stage, ed])
      tokens.forEach((t, j) => el.style.setProperty('--' + (t === 'shadow' ? 'shadeColor' : t), c[j]));
    // Keep the editor usable even when custom text and surface colors coincide.
    if (contrast(c[0], c[2]) < 3 || contrast(c[1], c[2]) < 3)
      tokens.forEach((t, j) =>
        ed.style.setProperty('--' + (t === 'shadow' ? 'shadeColor' : t), presets[2].colors[j]),
      );
    stage.dataset.bg = theme.bg;
    let bg = bgColor(theme.bg);
    stage.style.setProperty(
      '--wallpaper',
      theme.bg === 'photo' ? `url("${theme.photo}")` : `linear-gradient(${bg},${bg})`,
    );
    stage.style.setProperty('--outside', contrast(c[2], bg) >= 4.5 ? c[2] : readable(bg));
    ed.querySelectorAll('[data-preset]').forEach((b) => {
      let on = presets[b.dataset.preset].colors.join() === c.join();
      b.setAttribute('aria-pressed', on);
      b.querySelector('svg').style.display = on ? '' : 'none';
    });
    ed.querySelectorAll('[data-wall]').forEach((b) =>
      b.setAttribute('aria-pressed', b.dataset.wall === theme.bg),
    );
  }
  function field(j) {
    const name = j === 'custom' ? '自定义背景' : labels[j],
      v = j === 'custom' ? theme.custom : theme.colors[j];
    return `<div class="field"><span>${name}</span><div class="pair"><input type="color" data-idx="${j}" aria-label="${name}" value="${v}"><input type="text" aria-label="${name} HEX" value="${v}" maxlength="7" spellcheck="false" data-idx="${j}"></div></div>`;
  }
  function palette() {
    return (
      `<h4>字体与字号</h4><div class="grid">${[
        ['font', '系统默认', '等线', theme.font],
        ['size', '标准', '大字', theme.large],
      ]
        .map(
          ([k, a, b, v]) =>
            '<button class="choice" data-cmd="' + k + '">' + (v ? b : a) + i('refresh', 16) + '</button>',
        )
        .join('')}</div>` +
      '<h4>配色预设</h4>' +
      presets
        .map(
          ({ name, desc, colors: c }, j) =>
            `<button class="choice" data-preset="${j}"><span class="swatch" style="background:linear-gradient(90deg,${c[0]} 33%,${c[1]} 33% 66%,${c[3]} 66%)"></span><span><strong>${name}</strong><small>${desc}</small></span>${i('check')}</button>`,
        )
        .join('') +
      `<h4>快速配色</h4><div class="grid">${[0, 1, 2, 3].map(field).join('')}</div><details><summary>全部 14 项 CSS 颜色</summary>${tokens.map((_, j) => field(j)).join('')}</details><button class="copy" data-cmd="copy">${i('doc', 17)}复制 CSS 颜色值</button>`
    );
  }
  function wallpaper() {
    return (
      '<h4>背景选择</h4><div class="tiles">' +
      Object.entries(walls)
        .map(
          ([k, [name]]) =>
            `<button class="tile" data-wall="${k}"><span class="sample" style="background:${bgColor(k)}">${k === 'tide' ? wall : ''}</span>${name}</button>`,
        )
        .join('') +
      '</div><h4>纯色背景</h4>' +
      field('custom') +
      `<h4>本地图片</h4><input type="file" hidden id="uploadPhoto" accept="image/jpeg,image/png,image/webp"><button class="upload" data-cmd="upload">${i('plus')}选择背景图片</button><p class="hint">支持 JPG、PNG、WebP，最大 15 MB。图片居中裁剪，仅保存在此设备。</p>` +
      (theme.photo
        ? `<button class="choice" data-wall="photo"><img class="photoBox" alt="我的图片" src="${theme.photo}">${i('check')}</button><button class="remove" data-cmd="remove">移除图片</button>`
        : '')
    );
  }
  function drawEditor(keep = false) {
    const y = $('#bodyEdit')?.scrollTop || 0,
      expanded = ed.querySelector('details')?.open;
    ed.innerHTML = text(
      `<div class="cap"><b><span>◐</span>外观编辑器</b><button aria-label="取消" data-cmd="cancel">${i('close')}</button></div><div class="switch"><button data-cmd="palette" class="${tab === 'palette' ? 'active' : ''}">界面配色</button><button data-cmd="wallpaper" class="${tab === 'wallpaper' ? 'active' : ''}">背景</button></div><div id="bodyEdit">${tab === 'palette' ? palette() : wallpaper()}</div><div class="notice" role="status"></div><div class="actions"><button data-cmd="default">${tab === 'palette' ? '恢复默认配色' : '恢复默认背景'}</button><button class="save" data-cmd="save">${i('check', 17)}保存外观</button></div>`,
    );
    if (keep && expanded && ed.querySelector('details')) ed.querySelector('details').open = true;
    $('#bodyEdit').scrollTop = keep ? y : 0;
    apply();
  }
  function openEditor() {
    if (ed.hidden) before = JSON.stringify(theme);
    closeKeyView();
    ed.hidden = false;
    $('#app').inert = $('#setup').inert = true;
    document.body.classList.add('editing');
    drawEditor();
    ed.querySelector('button').focus();
  }
  async function closeEditor(save) {
    imageJob++;
    if (!save) theme = JSON.parse(before);
    else
      try {
        await api('PUT', '/local/appearance', theme);
        saved = true;
      } catch {
        themeNotice('无法保存，请检查设备存储空间或更换较小的图片。');
        return;
      }
    ed.hidden = true;
    $('#app').inert = $('#setup').inert = false;
    ed.replaceChildren();
    document.body.classList.remove('editing');
    apply();
  }
  function themeNotice(s) {
    ed.querySelector('.notice').textContent = text(s);
  }
  ed.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    let { cmd, preset, wall: w } = b.dataset;
    if (preset !== undefined) {
      theme.colors = [...presets[preset].colors];
      drawEditor(true);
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
      drawEditor(true);
      return;
    }
    if (cmd === 'save' || cmd === 'cancel') return closeEditor(cmd === 'save');
    if (cmd === 'upload') return $('#uploadPhoto').click();
    if (cmd === 'copy') {
      const s = ':root {\n' + tokens.map((t, j) => `  --${t}: ${theme.colors[j]};`).join('\n') + '\n}';
      try {
        await navigator.clipboard.writeText(s);
        if (!ed.hidden) themeNotice('已复制 14 项颜色值。');
      } catch {
        if (!ed.hidden) {
          themeNotice('请手动复制颜色值。');
          let a = document.createElement('textarea');
          a.value = s;
          ed.querySelector('.notice').append(a);
          a.select();
        }
      }
      return;
    }
    if (cmd === 'default') {
      if (tab === 'palette') theme.colors = initial().colors;
      else theme.bg = 'tide';
    }
    if (cmd === 'remove') {
      theme.photo = '';
      if (theme.bg === 'photo') theme.bg = 'tide';
    }
    if (['palette', 'wallpaper'].includes(cmd)) tab = cmd;
    drawEditor();
  });
  ed.addEventListener('input', (e) => {
    const el = e.target,
      j = el.dataset.idx;
    if (j === undefined) return;
    let val = el.value.trim();
    if (!val.startsWith('#')) val = '#' + val;
    if (!hex.test(val)) {
      el.setAttribute('aria-invalid', 'true');
      themeNotice('无效颜色');
      return;
    }
    el.removeAttribute('aria-invalid');
    if (j === 'custom') {
      theme.custom = val;
      theme.bg = 'custom';
      ed.querySelector('[data-wall=custom] .sample').style.background = val;
    } else theme.colors[j] = val;
    ed.querySelectorAll(`[data-idx="${j}"]`).forEach((x) => {
      if (x !== el) x.value = val;
    });
    apply();
    themeNotice(
      contrast(theme.colors[1], theme.colors[2]) < 4.5 ? '文字和表面对比度较低，建议调整颜色。' : '',
    );
  });
  ed.addEventListener('focusout', (e) => {
    const el = e.target,
      j = el.dataset.idx;
    if (j !== undefined) el.value = j === 'custom' ? theme.custom : theme.colors[j];
  });
  ed.addEventListener('change', async (e) => {
    if (e.target.id !== 'uploadPhoto') return;
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 15 * 1024 * 1024)
      return themeNotice('请选择 15 MB 以内的 JPG、PNG 或 WebP 图片。');
    const job = ++imageJob;
    try {
      const img = await createImageBitmap(file);
      if (job !== imageJob) {
        img.close();
        return;
      }
      const canvas = document.createElement('canvas'),
        scale = Math.min(1, 1920 / Math.max(img.width, img.height));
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
      $('#bodyEdit').scrollTop = $('#bodyEdit').scrollHeight;
    } catch {
      if (job === imageJob) themeNotice('图片无法读取，请尝试其他图片。');
    }
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !ed.hidden) {
        e.stopImmediatePropagation();
        closeEditor(false);
      }
    },
    true,
  );

  async function resetPalette() {
    followSystem();
    apply();
    await api('PUT', '/local/appearance', theme);
    saved = true;
  }
  return { load, open: openEditor, text, resetPalette };
})();
