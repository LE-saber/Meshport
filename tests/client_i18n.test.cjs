const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '../internal/agent/web');

function i18n(saved, browser = 'zh-CN') {
  const scope = { window: {}, navigator: { language: browser }, localStorage: { getItem: () => saved } };
  vm.createContext(scope);
  for (const file of ['zh-CN.js', 'en.js', 'i18n.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), scope);
  }
  return scope;
}

test('English is the default even on non-English browsers', () => {
  const s = i18n(null);
  assert.equal(s.mpLanguage(), 'en');
  assert.equal(s.mpText('裝置名稱'), 'Device name');
});

test('existing Chinese language preferences remain available', () => {
  for (const language of ['zh-CN', 'zh-TW']) {
    const s = i18n(language);
    assert.equal(s.mpText('裝置名稱'), language === 'zh-CN' ? '设备名称' : '裝置名稱');
  }
});

test('translation only covers interface strings, not arbitrary user data', () => {
  for (const language of ['en', 'zh-CN', 'zh-TW']) {
    const s = i18n(language);
    assert.equal(s.mpText('用戶自己的裝置 🐱 mpe_private'), '用戶自己的裝置 🐱 mpe_private');
  }
});

test('en.js and zh-CN.js have exact key parity and zero CJK in English values', () => {
  const s = i18n('en');
  const cnKeys = Object.keys(s.window.MP_CLIENT_ZH_CN).sort();
  const enKeys = Object.keys(s.window.MP_CLIENT_EN).sort();
  assert.deepEqual(enKeys, cnKeys, 'en.js and zh-CN.js keys must match exactly');
  for (const key of enKeys) {
    assert.ok(s.window.MP_CLIENT_EN[key], 'missing English translation for: ' + key);
    assert.equal(/[\u3400-\u9fff]/u.test(s.window.MP_CLIENT_EN[key]), false, 'untranslated CJK in English value for: ' + key);
  }
});

test('all mpText literals and data-i18n keys exist in both dictionaries', () => {
  const s = i18n('en');
  const used = new Set();
  for (const file of ['ui.js', 'i18n.js', 'enrollment.js', 'keys.js', 'updates.js', 'appearance.js', 'app.js']) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    for (const m of src.matchAll(/mpText\('((?:\\'|[^'])*)'\)/g)) used.add(m[1].replace(/\\'/g, "'"));
    for (const m of src.matchAll(/mpText\("((?:\\"|[^"])*)"\)/g)) used.add(m[1].replace(/\\"/g, '"'));
  }
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const m of html.matchAll(/data-i18n="([^"]+)"/g)) used.add(m[1]);
  for (const k of used) {
    assert.ok(Object.prototype.hasOwnProperty.call(s.window.MP_CLIENT_EN, k), 'missing in en.js: ' + k);
    assert.ok(Object.prototype.hasOwnProperty.call(s.window.MP_CLIENT_ZH_CN, k), 'missing in zh-CN.js: ' + k);
  }
});

test('zero native <select> elements exist anywhere in internal/agent/web', () => {
  for (const file of fs.readdirSync(root)) {
    if (!/\.(html|js|css)$/.test(file)) continue;
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    assert.equal(/<select\b/i.test(src), false, 'found native <select> tag in ' + file);
    assert.equal(/createElement\(\s*['"]select['"]\s*\)/i.test(src), false, 'found createElement("select") in ' + file);
    assert.equal(/h\(\s*['"]select['"]/i.test(src), false, 'found h("select") in ' + file);
  }
});
