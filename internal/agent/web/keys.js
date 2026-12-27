/* Key details are fetched only after local password verification, never kept in S.
 * Only auto-closes on window.blur AFTER keys are unlocked and visible, so password managers work smoothly. */
'use strict';
let activeKeyView = null;
let keyViewUnlocked = false;
function closeKeyView() { if (activeKeyView) activeKeyView(); }
function openKeyView(backup = false) {
  backup = backup === true;
  closeKeyView();
  let setup = !(S.state && S.state.key_password_set), timer = null;
  const opener = document.activeElement;
  const password = h('input', { class: 'input', type: 'password', autocomplete: setup ? 'new-password' : 'current-password', 'aria-label': mpText('密鑰密碼') });
  const confirmation = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': mpText('確認密鑰密碼') });
  const error = h('div', { class: 'err small', role: 'alert' });
  const dialog = h('dialog', { class: 'key-dialog mp-dialog', 'aria-label': mpText('查看自己的密鑰') });
  const close = () => {
    clearTimeout(timer);
    password.value = '';
    confirmation.value = '';
    keyViewUnlocked = false;
    dialog.replaceChildren();
    if (dialog.open) dialog.close();
    dialog.remove();
    if (activeKeyView === close) activeKeyView = null;
    if (opener && typeof opener.focus === 'function' && opener.isConnected) {
      try { opener.focus({ preventScroll: true }); } catch (_) { }
    }
  };
  activeKeyView = close;
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  const submit = h('button', { class: 'btn primary', type: 'submit' }, backup ? mpText('加密備份裝置密鑰') : setup ? mpText('設定並查看') : mpText('解鎖查看'));
  const form = h('form', {
    class: 'key-form',
    onsubmit: async (e) => {
      e.preventDefault(); error.textContent = ''; submit.disabled = true;
      try {
        const value = password.value;
        if (setup) {
          await api('POST', '/local/keys/password', { password: value, confirmation: confirmation.value });
          S.state.key_password_set = true; setup = false;
        }
        if (!dialog.isConnected) return;
        if (backup) {
          await api('POST', '/local/keys/backup', { password: value });
          close(); toast(mpText('加密備份已儲存至個人伺服器')); return;
        }
        const keys = await api('POST', '/local/keys/view', { password: value });
        password.value = ''; confirmation.value = '';
        if (!dialog.isConnected) return;
        keyViewUnlocked = true;
        const rows = [
          [mpText('身分公鑰'), keys.identity_public_key],
          [mpText('身分金鑰指紋'), keys.identity_fingerprint],
          [mpText('E2E 公鑰'), keys.e2e_public_key],
          [mpText('伺服器公鑰指紋'), keys.server_fingerprint || ''],
        ];
        dialog.replaceChildren(h('div', { class: 'key-form' },
          h('div', { class: 'mp-dialog-head' },
            h('h2', null, mpText('自己的密鑰資訊')),
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': mpText('關閉'), onclick: close }, icon('x', 18))),
          h('p', { class: 'small muted', style: 'margin:0' }, mpText('關閉、切換到背景或 60 秒後自動隱藏。')),
          h('dl', { class: 'kv key-values' }, ...rows.flatMap(([label, val]) => [
            h('dt', null, label),
            h('dd', null, val
              ? h('div', { class: 'key-row' },
                  h('span', { class: 'mono' }, val),
                  h('button', {
                    type: 'button', class: 'icon-btn', title: mpText('複製'), 'aria-label': mpText('複製') + ' ' + label,
                    onclick: () => copyText(val, mpText('已複製')),
                  }, icon('copy', 16)))
              : h('span', { class: 'muted' }, mpText('未綁定'))),
          ])),
          h('div', { class: 'row', style: 'justify-content:flex-end' },
            h('button', { class: 'btn primary', type: 'button', onclick: close }, mpText('隱藏並關閉')))));
        timer = setTimeout(close, 60000);
      } catch (ex) {
        password.value = ''; confirmation.value = '';
        if (dialog.isConnected) error.textContent = mpText(ex.message);
      } finally { submit.disabled = false; }
    },
  },
  h('div', { class: 'mp-dialog-head' },
    h('h2', null, backup ? mpText('加密備份裝置密鑰') : setup ? mpText('首次查看：設定密鑰密碼') : mpText('查看自己的密鑰')),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': mpText('關閉'), onclick: close }, icon('x', 18))),
  h('p', { class: 'small muted', style: 'margin:0' }, backup ? mpText('使用密鑰密碼在本機加密身分與 P2P 私鑰，不含聊天紀錄。請使用獨立長密碼，輪替密鑰後重新備份。') : setup ? mpText('請設定自己的查看密碼，至少 8 個字元。之後每次查看都需要輸入。') : mpText('請輸入自己的密鑰密碼。')),
  h('label', { class: 'field' }, h('span', null, mpText('密鑰密碼')), password),
  setup ? h('label', { class: 'field' }, h('span', null, mpText('確認密鑰密碼')), confirmation) : null,
  error,
  h('div', { class: 'row', style: 'justify-content:flex-end' },
    h('button', { class: 'btn', type: 'button', onclick: close }, mpText('取消')), submit));
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  password.focus();
}
document.addEventListener('visibilitychange', () => { if (document.hidden && keyViewUnlocked) closeKeyView(); });
window.addEventListener('blur', () => { if (keyViewUnlocked) closeKeyView(); });
