// Solus：官方 downloads.getsol.us，/isos/<日期>/ 平铺各桌面版 ISO（滚动版，取最新日期目录）

import { listDir } from '../lib.js';

export default async function () {
  const base = 'https://downloads.getsol.us';
  const dated = (await listDir(base, '/isos/')).dirs.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const latest = dated.at(-1);
  if (!latest) return [];
  const dirPath = '/isos/' + latest + '/';
  const { files } = await listDir(base, dirPath);
  const out = [];
  for (const f of files) {
    const m = f.match(/^Solus-(Budgie|GNOME|Plasma|Xfce)-Release-\d{4}-\d{2}-\d{2}\.iso$/);
    if (!m) continue;
    out.push({
      variant: m[1] + ' 桌面',
      arch: 'amd64',
      mirrors: [{ name: '官方源', url: base + dirPath + f }],
      torrent: base + '/torrents/' + f + '.torrent',
      checksumUrl: base + dirPath + f + '.sha256sum',
    });
  }
  return out.length ? [{ version: 'rolling（' + latest + '）', lts: false, files: out }] : [];
}

// Garuda Linux：官方构建站 iso.builds.garudalinux.org，
// /iso/garuda/<桌面>/<YYMMDD>/ 内平铺 ISO + .sha256 + .torrent（滚动版，各桌面取最新构建）
