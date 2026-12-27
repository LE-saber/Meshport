'use strict';
function updateControls() {
  const out = h('div', { class: 'small muted', role: 'status' });
  const platKey = {
    windows: '解壓縮後執行 Install-Meshport.cmd，保留原裝置身分與資料夾。',
    android: '下載後開啟 APK 並確認更新。簽章衝突時請保留舊版，不要解除安裝。',
    linux: '下載新版執行檔並取代舊檔後重新啟動 Meshport，保留原裝置身分與資料夾。',
  };
  const check = h(
    'button',
    {
      type: 'button',
      class: 'btn',
      onclick: async () => {
        check.disabled = true;
        out.textContent = '…';
        try {
          const v = await api('GET', '/local/update');
          if (!v.url) {
            out.textContent = mpText('沒有更新的公開版本');
            return;
          }
          const hint = platKey[S.state.platform] ? mpText(platKey[S.state.platform]) : '';
          out.replaceChildren(
            h(
              'a',
              { class: 'btn primary', href: v.url, target: '_blank', rel: 'noopener noreferrer' },
              icon('download', 16),
              mpText('下載更新') + ' ' + v.version,
            ),
            hint ? h('p', { style: 'margin:8px 0 0' }, hint) : null,
          );
        } catch {
          out.textContent = mpText('無法檢查 GitHub 版本，請稍後重試。');
        } finally {
          check.disabled = false;
        }
      },
    },
    icon('refresh', 16),
    mpText('檢查更新'),
  );
  return h(
    'div',
    { class: 'grid' },
    h(
      'div',
      { class: 'row' },
      h('span', { class: 'grow small muted' }, 'Meshport ' + (S.state.version || '')),
      check,
    ),
    out,
  );
}
