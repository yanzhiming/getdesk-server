// openKylin（开放麒麟）：官网下载中心的镜像项通过 download-smp.php?id= 302 指向真实 ISO
// （3.0 走 cdimage.openkylin.top，旧版/部分架构走就近镜像）。id 随官网发布中心变动，
// 新大版本/新下载项出现时需在下方补充 id（可从 os-cn.html 的 DOWNLOAD_PAGE_DATA 或 md5 页核对）。


import { execFileAsync } from '../lib.js';

export default async function () {
  const MD5_URL = 'https://www.openkylin.top/md5.html';
  const ITEMS = [
    ['3.0', 'x86_64', 131], ['3.0', 'arm64', 132], ['3.0', 'loong64', 133],
    ['2.0 SP2', 'x86_64', 116], ['2.0 SP2', 'arm64', 118], ['2.0 SP2', 'loong64', 117],
  ];
  async function redirectTo(id) {
    const url = 'https://www.openkylin.top/downloads/download-smp.php?id=' + id;
    try {
      const { stdout } = await execFileAsync(
        'curl', ['-s', '-I', '-L', '--max-time', '15', '-o', '/dev/null', '-w', '%{url_effective}', url],
        { timeout: 20000 }
      );
      const u = stdout.trim();
      // 仅当最终跳转目标是真实 ISO 才采用，避免把 PHP 下载页（200 而非 302）当 ISO 写入
      return /^https?:\/\//i.test(u) && /\.iso$/i.test(u) ? u : null;
    } catch { return null; }
  }
  const byVersion = new Map();
  for (const [ver, arch, id] of ITEMS) {
    const iso = await redirectTo(id);
    if (!iso) { console.warn('  openKylin id ' + id + ' 解析失败'); continue; }
    if (!byVersion.has(ver)) byVersion.set(ver, []);
    byVersion.get(ver).push({
      variant: 'Desktop',
      arch,
      mirrors: [{ name: '官方下载（自动就近）', url: iso }],
      torrent: null,
      checksumUrl: MD5_URL,
    });
  }
  return [...byVersion.entries()]
    .sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }))
    .map(([ver, files]) => ({ version: ver, lts: false, files }))
    .filter((v) => v.files.length);
}


// NixOS：官方下载页指向 channels.nixos.org/<稳定通道>/latest-nixos-<类型>-<架构>-linux.iso，
// 自动取当前稳定通道并推算上一通道（NixOS 每年 .05/.11 两个稳定版）。
