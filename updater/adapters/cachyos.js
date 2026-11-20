// CachyOS：官网下载页改为 JS 渲染无法抓取，改从国内镜像（中科大，失败时自动转移到
// 清华/南大）的 cachyos/ISO/<版本>/<构建日期>/ 目录列表发现 ISO；
// 多源镜像链接由 mirrors-merge.js 从 catalog 合入，官方源按 mirrorPath 推导兜底。

import { listDir } from '../lib.js';

const EDITIONS = [
  ['desktop', 'Desktop（桌面版）'],
  ['handheld', 'Handheld（掌机版）'],
];

export default async function () {
  const out = [];
  for (const [edition, label] of EDITIONS) {
    try {
      const { dirs } = await listDir('https://mirrors.ustc.edu.cn', '/cachyos/ISO/' + edition + '/');
      // 构建日期目录（YYMMDD），取最新
      const builds = dirs.filter((d) => /^\d{6}$/.test(d)).sort();
      const build = builds.at(-1);
      if (!build) continue;
      const { files } = await listDir('https://mirrors.ustc.edu.cn', '/cachyos/ISO/' + edition + '/' + build + '/');
      const iso = files.find((f) => /^cachyos-.+-linux-\d{6}\.iso$/.test(f));
      if (!iso) continue;
      out.push({
        variant: label,
        arch: 'x86_64',
        // 镜像站相对路径（/cachyos/ISO/<版本>/<构建日期>/<文件>），供 catalog 合入与官方兜底使用
        mirrorPath: '/cachyos/ISO/' + edition + '/' + build + '/' + iso,
        mirrors: [],
        torrent: null,
        checksumUrl: 'https://cdn77.cachyos.org/ISO/' + edition + '/' + build + '/' + iso + '.sha256',
      });
    } catch {
      /* 单个版本抓取失败跳过，不影响其它版本 */
    }
  }
  return out.length ? [{ version: 'rolling（' + (out[0].mirrorPath.match(/\/(\d{6})\//)?.[1] ?? '') + '）', lts: false, files: out }] : [];
}

// Omarchy（DHH 出品）：官网首页提供 iso.omarchy.org 直链与 SHA256
