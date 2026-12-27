const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '../internal/console/web');

function app(respond = () => ({})) {
  const requests = [];
  const scope = {
    window: { addEventListener() {} }, document: { addEventListener() {} },
    requestAnimationFrame: () => 1, setTimeout: () => 1, clearTimeout() {},
    location: { origin: 'http://127.0.0.1:18080', hash: '', pathname: '/' },
    fetch: async (url, options) => {
      requests.push({ url, options });
      const value = await respond(url, options);
      return { ok: true, status: 200, text: async () => JSON.stringify(value) };
    },
  };
  vm.createContext(scope);
  for (const file of ['theme.js', 'strings.js', 'zh-CN.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), scope);
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const end = source.lastIndexOf('  boot();');
  assert.ok(end > 0);
  vm.runInContext(source.slice(0, end) + `
    window.testApp = { ST, D, grantForm, formVals, adminVals, api, T, initPrefs };
  })();`, scope);
  const a = scope.window.testApp;
  a.ST.lang = 'en'; a.ST.theme = 'light';
  a.D.me = { role: 'admin', user: { username: 'admin' } };
  return { a, requests, scope };
}

test('grant form handles empty/inactive devices and provides permanent authorization', () => {
  for (const items of [[], [{ id: 'pending', status: 'pending' }]]) {
    const { a } = app(); a.D.devices = { items };
    a.grantForm();
    assert.equal(a.ST.overlay, null);
    assert.ok(a.ST.toast);
  }
  const { a } = app();
  a.D.devices = { items: [{ id: 'target', name: 'Target', status: 'active', level: 'guest' }] };
  a.grantForm();
  assert.equal(a.ST.overlay, 'form');
  const durations = a.ST.fm.cfg.fields.find(f => f.k === 'duration').opts.map(o => o.v);
  assert.deepEqual(Array.from(durations), ['1h', '6h', '24h', '7d', '30d', 'perm']);
});

test('Simplified Chinese preserves original languages and device data', () => {
  const {a,scope} = app();
  for (const lang of ['zh','zhCN','ja','en']) {
    a.ST.lang = lang; a.ST.page = 'devices';
    a.D.devices = {items:[{id:'d1',name:'繁體裝置 🐱',status:'active',level:'guest'}]};
    const view = a.adminVals(a.T.pal(false,'jade'));
    assert.ok(view.s.fDuration);
    assert.equal(view.devRows[0].name, '繁體裝置 🐱');
  }
  assert.equal(scope.window.MP_ZH_CN.fEnrollTitle, '注册新设备');
});

test('grant form submits target and duration with same-origin cookies and CSRF protection', async () => {
  const { a, requests } = app();
  a.D.devices = { items: [{ id: 'target', name: 'Target', status: 'active' }] };
  a.grantForm();
  await a.ST.fm.cfg.onSave({ target: 'target', level: 'member', duration: 'perm', reason: 'test' });
  const r = requests.at(-1);
  assert.equal(r.url, '/api/v1/admin/grants');
  assert.equal(r.options.credentials, 'same-origin');
  assert.ok(r.options.headers['X-Requested-With']);
  assert.deepEqual(JSON.parse(r.options.body), { target: 'target', level: 'member', duration: 'perm', reason: 'test' });
});

test('a rejected form preserves values and displays the server error', async () => {
  const { a } = app();
  a.D.devices = { items: [{ id: 'target', name: 'Target', status: 'active' }] };
  a.grantForm();
  a.ST.fm.cfg.onSave = async () => { throw Error('Rejected by server'); };
  await a.formVals(a.T.pal(false, 'jade'), () => [], () => ({})).save();
  assert.equal(a.ST.overlay, 'form');
  assert.equal(a.ST.fm.err, 'Rejected by server');
  assert.equal(a.ST.fm.v.target, 'target');
  assert.equal(a.ST.fm.busy, false);
});

test('communication view renders actual telemetry states and relay path', () => {
  const { a } = app(); a.ST.page = 'comms';
  a.D.sessions = { items: [{ id: 's1', a: 'A', b: 'B', state: 'up', path: 'relay', mode: 'auto', via: 'TURN relay', rate_bps: 100 }] };
  const view = a.adminVals(a.T.pal(false, 'jade'));
  assert.equal(view.commRows.length, 1);
  assert.equal(view.commRows[0].via, 'TURN relay');
  assert.ok(view.commRows[0].stLabel);
  assert.notEqual(view.commRows[0].stLabel, 'up');
});

test('console starts in English without a saved language preference', () => {
  const { a } = app();
  a.initPrefs();
  assert.equal(a.ST.lang, 'en');
});

test('v0.2.0 console views expose groups, enroll tokens, temp blocks, sessions, audit, db check, and backup meta', () => {
  const { a, scope } = app();
  a.ST.page = 'devices';
  a.D.devices = { items: [{ id: 'd1', did: 'DEV1', name: 'Phone', status: 'active', level: 'member', group_id: 'g1', has_key_backup: false, online: true }] };
  a.D.groups = { items: [{ id: 'g1', name: 'Home', description: 'Home devices' }] };
  a.D['enroll-tokens'] = { items: [{ id: 'e1', note: 'New phone', level: 'guest', uses_left: 1, expires_at: '2026-12-30T00:00:00Z' }] };
  a.ST.overlay = 'drawer'; a.ST.drawerId = 'd1';
  a.D.dev.d1 = { device: a.D.devices.items[0], connection: { ip: '1.2.3.4', since: '2026-12-25T00:00:00Z' }, logins: [{ ip: '1.2.3.4', success: true, at: '2026-12-25T01:00:00Z' }], grants: [{ level: 'member', duration: '7d', status: 'approved', created_at: '2026-12-25T01:00:00Z' }] };
  let view = a.adminVals(a.T.pal(false, 'jade'));
  assert.equal(view.groupRows.length, 1);
  assert.equal(view.enrollRows.length, 1);
  assert.equal(view.dv.recoverDisabled, 'true');
  assert.equal(view.dv.hasConn, true);
  assert.equal(view.dv.hasLogins, true);
  assert.equal(view.dv.hasGrants, true);

  a.ST.overlay = null; a.ST.page = 'security';
  a.D['security/logins'] = { items: [], temp_blocks: [{ kind: 'ip', ip: '9.9.9.9', until: '2026-12-26T00:00:00Z' }, { kind: 'subject', subject: 'alice', until: '2026-12-26T00:00:00Z' }] };
  a.D['security/sessions'] = { items: [{ kind: 'web', id: 's1', subject: 'admin', ip: '1.2.3.4', current: true, created_at: '2026-12-25T00:00:00Z' }] };
  view = a.adminVals(a.T.pal(false, 'jade'));
  assert.equal(view.tempBlockRows.length, 2);
  assert.equal(view.sessionRows.length, 1);
  assert.equal(view.sessionRows[0].current, true);

  a.ST.page = 'monitor';
  a.D.audit = { items: [{ actor: 'admin', action: 'device.updated', target_type: 'device', target_id: 'd1', ip: '1.2.3.4', at: '2026-12-25T02:00:00Z' }] };
  view = a.adminVals(a.T.pal(false, 'jade'));
  assert.equal(view.auditRows.length, 1);

  a.ST.page = 'system';
  a.D['system/db'] = { engine: 'SQLite 3', path: '/data/meshport.db', integrity: 'ok', rows: { devices: 1 } };
  a.D['system/backups'] = { items: [{ id: 'b1', file: 'bak.db', kind: 'manual', size: 1024, sha256: 'abcdef1234567890', status: 'ok', created_at: '2026-12-25T00:00:00Z' }], schedule: { hour_utc: 3, keep: 14 } };
  a.D['system/webhooks'] = { items: [{ id: 'w1', name: 'Ops', url: 'https://example.com/hook', events: ['alert.*'], enabled: true, fail_count: 2 }] };
  view = a.adminVals(a.T.pal(false, 'jade'));
  assert.equal(view.dbHasTables, true);
  assert.equal(view.bkRows[0].hasMeta, true);
  assert.equal(view.hookRows[0].hasFail, true);

  assert.equal(scope.window.MP_ZH_CN.searchPh, '搜索设备、IP、用户…');
  assert.equal(scope.window.MP_ZH_CN.memory, '内存');
  assert.equal(scope.window.MP_ZH_CN.auditTrail, '审计日志');
  assert.equal(a.T.accents().jade.bg, '#0E7C86');
});

test('FRP mapping modal preserves subdomain, multi-domain, secret key, and options', () => {
  const { a } = app();
  a.ST.page = 'frp';
  a.D['frp/nodes'] = { items: [{ id: 'n1', name: 'main', public_addr: 'frp.example.com', subdomain_host: 'apps.example.com' }] };
  a.D['frp/mappings'] = { items: [{ id: 'm1', name: 'web', device_id: 'd1', node_id: 'n1', proto: 'https', local_ip: '127.0.0.1', local_port: 8443, subdomain: 'dash', domains: ['a.example.com', 'b.example.com'], secret_key: 'sec-123', bandwidth_limit: '10MB', use_encryption: true, use_compression: true }] };
  a.D.devices = { items: [{ id: 'd1', name: 'Server', status: 'active', level: 'member' }] };
  let view = a.adminVals(a.T.pal(false, 'jade'));
  view.mapRows[0].edit();
  assert.equal(a.ST.mf.subdomain, 'dash');
  assert.equal(a.ST.mf.domains, 'a.example.com, b.example.com');
  assert.equal(a.ST.mf.bw, '10MB');
  assert.equal(a.ST.mf.useCompression, true);
  view = a.adminVals(a.T.pal(false, 'jade'));
  assert.equal(view.mf.isWeb, true);
  assert.equal(view.mf.subdomain, 'dash');
  assert.equal(view.mf.domains, 'a.example.com, b.example.com');
});
