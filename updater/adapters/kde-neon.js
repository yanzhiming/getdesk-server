// KDE neon：files.kde.org，新布局为 /neon/images/<form>/<channel>/<YYYYMMDD-HHMM>/
// （兼容旧布局 /neon/images/<channel>/<YYYYMMDD-HHMM>/）

import { listDir } from '../lib.js';

export default async function () {
  const KDE = 'https://files.kde.org';
  const targets = [
    ['desktop/user', 'User 版（推荐）'],
    ['desktop/testing', 'Testing（测试版）'],
    ['desktop/unstable', 'Unstable（开发版）'],
    ['bigscreen/user', 'Bigscreen（大屏版）'],
  ];
  const out = [];
  for (const [subPath, label] of targets) {
    try {
      const { dirs } = await listDir(KDE, `/neon/images/${subPath}/`);
      const dated = dirs.filter((d) => /^\d{8}-\d{4}$/.test(d)).sort();
      const latest = dated.at(-1);
      if (!latest) continue;
      const dirPath = `/neon/images/${subPath}/${latest}/`;
      const { files } = await listDir(KDE, dirPath);
      const iso = files.find((f) => f.endsWith('.iso') && !/-current\.iso$/i.test(f))
        ?? files.find((f) => f.endsWith('.iso'));
      if (!iso) continue;
      const stem = iso.replace(/\.iso$/, '');
      const torrent = files.find((f) => f === `${iso}.torrent`) ?? null;
      const checksum = files.find((f) => f === `${stem}.sha256sum` || f === `${iso}.sha256sum` || f === `${iso}.sha256`) ?? null;
      out.push({
        version: `${label} (${latest.slice(0, 8)})`,
        lts: false,
        files: [{
          variant: 'Live 安装镜像',
          arch: 'amd64',
          mirrors: [
            { name: '官方源', url: KDE + dirPath + iso },
            { name: '版本目录页（备用）', url: KDE + `/neon/images/${subPath}/` },
          ],
          torrent: torrent ? KDE + dirPath + torrent : null,
          checksumUrl: checksum ? KDE + dirPath + checksum : null,
          fallbackUrl: 'https://neon.kde.org/download',
        }],
      });
    } catch { /* 跳过 */ }
  }
  return out;
}

// PureOS：downloads.pureos.net，<版本>/gnome/<日期>/
