// Garuda Linux：官方构建站 iso.builds.garudalinux.org，
// /iso/garuda/<桌面>/<YYMMDD>/ 内平铺 ISO + .sha256 + .torrent（滚动版，各桌面取最新构建）

import { listDir } from '../lib.js';

export default async function () {
  const base = 'https://iso.builds.garudalinux.org';
  const editionLabel = {
    'dr460nized': 'Dr460nized（KDE 旗舰版）', 'dr460nized-gaming': 'Dr460nized Gaming',
    gnome: 'GNOME', cinnamon: 'Cinnamon', xfce: 'XFCE', hyprland: 'Hyprland',
    sway: 'Sway', i3: 'i3', mokka: 'Mokka', 'kde-lite': 'KDE Lite',
  };
  const present = new Set((await listDir(base, '/iso/garuda/')).dirs);
  const files = [];
  let newestDate = '';
  for (const ed of Object.keys(editionLabel)) {
    if (!present.has(ed)) continue;
    try {
      const dated = (await listDir(base, '/iso/garuda/' + ed + '/')).dirs
        .filter((d) => /^\d{6}$/.test(d)).sort();
      const date = dated.at(-1);
      if (!date) continue;
      const dirPath = '/iso/garuda/' + ed + '/' + date + '/';
      const { files: dirFiles } = await listDir(base, dirPath);
      const iso = dirFiles.find((f) => f.endsWith('.iso'));
      if (!iso) continue;
      if (date > newestDate) newestDate = date;
      files.push({
        variant: editionLabel[ed],
        arch: 'x86_64',
        // 主链接保留当日 ISO 直链供用户直接下载，并附目录页作备用（上线前 verify-mirrors.mjs 会校验剔除失效直链）
        mirrors: [
          { name: '官方构建站', url: base + dirPath + iso },
          { name: '版本目录页（备用）', url: base + '/iso/garuda/' + ed + '/' },
        ],
        torrent: base + dirPath + iso + '.torrent',
        checksumUrl: base + dirPath + iso + '.sha256',
        fallbackUrl: 'https://garudalinux.org/downloads/',
      });
    } catch { /* 该桌面无可用构建则跳过 */ }
  }
  return files.length ? [{ version: 'rolling（' + newestDate + '）', lts: false, files }] : [];
}



// MX Linux：官方镜像监视页 rsync-mxlinux.org/mirmon 公布的 ISO 镜像布局，
// 路径统一为 <root>/MX/Final/<Xfce|KDE|Fluxbox>/MX-<版本>_<桌面>[_ahs]_x64.iso。
// 以交大 SJTUG 镜像为准抓目录，同相对路径在多个国内镜像生成下载链接。
