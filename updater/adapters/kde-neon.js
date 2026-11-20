// KDE neon：files.kde.org，各版本目录下日期子目录（目录名大小写不统一，按小写归一）

import { listDir } from '../lib.js';

export default async function () {
  const KDE = 'https://files.kde.org';
  const labelMap = {
    user: 'User 版（推荐）', testing: 'Testing', unstable: 'Unstable',
    bigscreen: 'Bigscreen', desktop: 'Desktop', desk: 'Desktop', dev: 'Dev（开发构建）',
  };
  let editions = [...new Map(
    (await listDir(KDE, '/neon/images/')).dirs.map((d) => [d.toLowerCase(), d])
  ).values()];
  // desk 为 desktop 的旧命名目录，二者并存时只取 desktop
  if (editions.some((e) => e.toLowerCase() === 'desktop')) {
    editions = editions.filter((e) => e.toLowerCase() !== 'desk');
  }
  const out = [];
  for (const ed of editions) {
    try {
      const dated = (await listDir(KDE, `/neon/images/${ed}/`)).dirs
        .filter((d) => /^\d{8}-\d{4}$/.test(d))
        .sort();
      const latest = dated.at(-1);
      if (!latest) continue;
      const dirPath = `/neon/images/${ed}/${latest}/`;
      const { files } = await listDir(KDE, dirPath);
      const iso = files.find((f) => f.endsWith('.iso'));
      if (iso) out.push({
        version: `${labelMap[ed.toLowerCase()] ?? ed} (${latest.slice(0, 8)})`,
        lts: false,
        // 滚动版文件级深链带构建日期，上游滚动删除旧档后隔天即 404；
        // 链接改指版本目录页（目录页永远有效，内含最新构建）
        files: [{
          variant: 'Live 安装镜像',
          arch: 'amd64',
          mirrors: [{ name: '官方源', url: KDE + `/neon/images/${ed}/` }],
          torrent: null,
          checksumUrl: null,
          fallbackUrl: 'https://neon.kde.org/download',
        }],
      });
    } catch { /* 跳过 */ }
  }
  return out;
}

// PureOS：downloads.pureos.net，<版本>/gnome/<日期>/
