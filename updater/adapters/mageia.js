// Mageia：kernel.org 镜像，iso/<版本>/<版本目录>/ 内单 ISO

import { listDir, buildFile } from '../lib.js';

export default async function () {
  const KERNEL = 'https://mirrors.edge.kernel.org';
  const top2 = (await listDir(KERNEL, '/mageia/iso/')).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  const labelMap = {
    '': '经典安装 DVD', 'Live-GNOME': 'Live (GNOME)', 'Live-Plasma': 'Live (KDE Plasma)', 'Live-Xfce': 'Live (XFCE)',
  };
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    try {
      const dirs = (await listDir(KERNEL, `/mageia/iso/${v}/`)).dirs.filter((d) => /x86_64$/.test(d));
      for (const d of dirs) {
        try {
          const dirPath = `/mageia/iso/${v}/${d}/`;
          const { files } = await listDir(KERNEL, dirPath);
          const iso = files.find((f) => f.endsWith('.iso'));
          if (iso) {
            const ed = d.match(/^Mageia-\d+-(.*)-x86_64$/)?.[1] ?? '';
            ver.files.push(buildFile({
              variant: labelMap[ed] ?? ed, arch: 'x86_64',
              mirrorPath: dirPath + iso, names: files, dirPath,
            }));
          }
        } catch { /* 跳过 */ }
      }
    } catch { /* 跳过 */ }
    return ver;
  }));
}

// KDE neon：files.kde.org，各版本目录下日期子目录（目录名大小写不统一，按小写归一）
