// CentOS Stream：/centos-stream/<N>-stream/BaseOS/<架构>/iso/
// Stream 9 提供 -latest- 常驻链接；Stream 10 起仅日期构建（如 20260922.0），
// 两种命名都接受：优先 latest，否则取日期最新的构建。

import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const top2 = (await listDir(USTC, '/centos-stream/')).dirs
    .filter((v) => /^\d+-stream$/.test(v))
    .map((v) => v.replace('-stream', ''))
    .sort((a, b) => b - a)
    .slice(0, 2);
  const variantMap = { dvd1: 'DVD', boot: 'Boot (网络安装)' };
  return Promise.all(top2.map(async (n) => {
    const ver = { version: `${n} Stream`, lts: false, files: [] };
    for (const arch of ['x86_64', 'aarch64']) {
      try {
        const dirPath = `/centos-stream/${n}-stream/BaseOS/${arch}/iso/`;
        const { files } = await listDir(USTC, dirPath);
        for (const key of ['dvd1', 'boot']) {
          const candidates = files
            .map((f) => f.match(new RegExp(`^CentOS-Stream-\\d+-(latest|\\d{8}\\.\\d)-${arch}-${key}\\.iso$`))?.[0])
            .filter(Boolean);
          const iso = candidates.find((f) => f.includes('-latest-')) ?? candidates.sort().at(-1);
          if (iso) ver.files.push(buildFile({
            variant: variantMap[key], arch, mirrorPath: dirPath + iso, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
    }
    return ver;
  }));
}

// Gentoo：滚动构建，/gentoo/releases/amd64/autobuilds/current-install-amd64-minimal/
