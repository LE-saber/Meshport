/* Local UI strings only: never translate device names, messages or key material.
 * Kept strictly DOM-safe at load time so tests can execute it in Node vm. */
'use strict';
function mpLanguage() {
  // Explicit preferences are kept across upgrades; a fresh client starts in English.
  try { const saved = localStorage.getItem('meshport.language'); if (['en', 'zh-CN', 'zh-TW'].includes(saved)) return saved; } catch (_) { }
  return 'en';
}
function mpText(text) {
  const lang = mpLanguage();
  if (lang === 'en') return (window.MP_CLIENT_EN || {})[text] || text;
  return lang === 'zh-CN' ? ((window.MP_CLIENT_ZH_CN || {})[text] || text) : text;
}
function mpApplyLanguage() {
  document.documentElement.lang = { en: 'en', 'zh-CN': 'zh-Hans-CN', 'zh-TW': 'zh-Hant-TW' }[mpLanguage()];
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = mpText(el.dataset.i18n);
}
async function mpSetLanguage(value) {
  try {
    await api('PATCH', '/local/settings', { language: value });
    localStorage.setItem('meshport.language', value);
    location.reload();
  } catch (e) { toast(e.message, true); }
}
function mpLanguagePicker() {
  const options = [
    { value: 'en', label: 'English' },
    { value: 'zh-TW', label: '繁體中文' },
    { value: 'zh-CN', label: '简体中文' },
  ];
  if (typeof mpSelect === 'function') {
    return mpSelect({
      options,
      value: mpLanguage(),
      label: mpText('語言 / Language'),
      ariaLabel: 'Language',
      onChange: (val) => mpSetLanguage(val),
    });
  }
  // Minimal non-DOM/fallback button group if ui.js has not loaded yet
  const wrap = document.createElement('div');
  wrap.className = 'seg';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'Language');
  for (const o of options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = o.label;
    if (o.value === mpLanguage()) btn.className = 'on';
    btn.onclick = () => mpSetLanguage(o.value);
    wrap.append(btn);
  }
  return wrap;
}
