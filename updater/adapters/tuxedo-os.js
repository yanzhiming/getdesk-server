// TUXEDO OS：官方 ISO 列表页 os.tuxedocomputers.com，文件名带时间戳

import { fetchText } from '../lib.js';

export default async function () {
  const html = await fetchText('https://os.tuxedocomputers.com/');
  const names = [...html.matchAll(/TUXEDO-OS-(\d{12})\.iso/g)].map((x) => x[1]).sort();
  const stamp = names.at(-1);
  if (!stamp) return [];
  const base = 'https://os.tuxedocomputers.com/TUXEDO-OS-' + stamp + '.iso';
  const date = stamp.slice(0, 4) + '.' + stamp.slice(4, 6) + '.' + stamp.slice(6, 8);
  return [{
    version: 'rolling（' + date + '）',
    lts: false,
    files: [{
      variant: 'KDE Plasma 桌面版',
      arch: 'x86_64',
      mirrors: [{ name: '官方源', url: base }],
      torrent: base + '.torrent',
      checksumUrl: null,
    }],
  }];
}

// Linuxfx（现品牌 Winux）：官网给出 SourceForge 官方镜像文件名
