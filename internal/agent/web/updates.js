'use strict';
const extraStrings = {
  backup: ['Back up device keys', '加密备份设备密钥', '加密備份裝置密鑰'],
  backupHint: [
    'Your key password encrypts both private keys on this device. Use a strong, unique password. Chat history is excluded. Back up again after key rotation.',
    '使用密钥密码在本机加密身份和 P2P 私钥，不含聊天记录。请使用独立长密码，轮换密钥后重新备份。',
    '使用密鑰密碼在本機加密身分與 P2P 私鑰，不含聊天紀錄。請使用獨立長密碼，輪替密鑰後重新備份。',
  ],
  saved: [
    'Encrypted backup saved to your server',
    '加密备份已保存到个人服务器',
    '加密備份已儲存至個人伺服器',
  ],
  wrong: ['Invalid recovery code or password', '恢复码或密码不正确', '復原碼或密碼不正確'],
  restore: ['Restore device', '恢复原设备', '復原原裝置'],
  recoveryHint: [
    'Moving devices? Close the old client and scan or paste its recovery code here.',
    '换机时先退出旧客户端，在这里扫描或粘贴管理页的恢复码。',
    '換機時先結束舊用戶端，在此掃描或貼上管理頁的復原碼。',
  ],
  check: ['Check for updates', '检查更新', '檢查更新'],
  none: ['No newer published build', '没有更新的公开版本', '沒有更新的公開版本'],
  download: ['Download update', '下载更新', '下載更新'],
  windows: [
    'Extract the ZIP and run Install-Meshport.cmd. Your identity stays in the same data folder.',
    '解压后运行 Install-Meshport.cmd，原设备身份和数据目录保持不变。',
    '解壓縮後執行 Install-Meshport.cmd，保留原裝置身分與資料夾。',
  ],
  android: [
    'Open the downloaded APK and confirm Update. Never uninstall to resolve a signature conflict.',
    '下载后打开 APK 并确认更新。遇到签名冲突请保留旧版，不要卸载。',
    '下載後開啟 APK 並確認更新。簽章衝突時請保留舊版，不要解除安裝。',
  ],
  failed: [
    'Cannot reach GitHub. Try again later.',
    '无法检查 GitHub 版本，请稍后重试。',
    '無法檢查 GitHub 版本，請稍後再試。',
  ],
};
function extra(k) {
  return extraStrings[k][{ en: 0, 'zh-CN': 1, 'zh-TW': 2 }[mpLanguage()]];
}
function updateControls() {
  const out = h('div', { class: 'small muted', role: 'status' });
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
            out.textContent = extra('none');
            return;
          }
          out.replaceChildren(
            h(
              'a',
              { class: 'btn primary', href: v.url, rel: 'noreferrer' },
              extra('download') + ' ' + v.version,
            ),
            h('p', null, extraStrings[S.state.platform] ? extra(S.state.platform) : ''),
          );
        } catch {
          out.textContent = extra('failed');
        } finally {
          check.disabled = false;
        }
      },
    },
    extra('check'),
  );
  return h(
    'div',
    { class: 'grid' },
    h(
      'div',
      { class: 'row' },
      h('span', { class: 'grow small muted' }, 'Meshport ' + S.state.version),
      check,
    ),
    out,
  );
}
