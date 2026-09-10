// Manjaro：官网 x86 下载页直接列出各桌面版 ISO（download.manjaro.org，滚动版按桌面分组）

import { fetchText } from '../lib.js';

export default async function () {
  const html = await fetchText('https://manjaro.org/products/download/x86');
  const editionLabel = { kde: 'KDE Plasma', xfce: 'Xfce', gnome: 'GNOME', cinnamon: 'Cinnamon', i3: 'i3' };
  const byVersion = new Map(); // 版本 -> [{ label, url }]
  for (const m of html.matchAll(/href="(https:\/\/download\.manjaro\.org\/([a-z0-9]+)\/([\d.]+)\/[^"]+\.iso)"/g)) {
    const url = m[1], ed = m[2], ver = m[3];
    const label = editionLabel[ed] ?? ed;
    if (!byVersion.has(ver)) byVersion.set(ver, []);
    byVersion.get(ver).push({ label, url });
  }
  return [...byVersion.entries()]
    .sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }))
    .map(([ver, list]) => ({
      version: ver,
      lts: false,
      files: list.map(({ label, url }) => ({
        variant: label + ' 桌面版',
        arch: 'x86_64',
        mirrors: [{ name: '官方源', url }],
        torrent: null,
        checksumUrl: null,
      })),
    }))
    .filter((v) => v.files.length);
}

// Solus：官方 downloads.getsol.us，/isos/<日期>/ 平铺各桌面版 ISO（滚动版，取最新日期目录）
