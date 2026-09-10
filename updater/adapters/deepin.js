// deepin：/deepin-cd/releases/<版本>/<架构>/deepin-desktop-community-*.iso

import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const releases = (await listDir(USTC, '/deepin-cd/releases/')).dirs
    .filter((v) => /^\d+(\.\d+)*$/.test(v));
  const byMajor = new Map();
  for (const v of releases) {
    const major = v.split('.')[0];
    if (!byMajor.has(major) || v.localeCompare(byMajor.get(major), undefined, { numeric: true }) > 0) byMajor.set(major, v);
  }
  const top2 = [...byMajor.values()].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).slice(0, 2);
  const archLabel = { amd64: 'amd64', arm64: 'arm64', loong64: 'loong64', riscv64: 'riscv64', loongarch64: 'loongarch64' };
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    try {
      const arches = (await listDir(USTC, `/deepin-cd/releases/${v}/`)).dirs;
      for (const a of arches) {
        try {
          const dirPath = `/deepin-cd/releases/${v}/${a}/`;
          const { files } = await listDir(USTC, dirPath);
          const iso = files.find((f) => /^deepin-desktop-community-.+\.iso$/.test(f))
            ?? files.find((f) => /^deepin-desktop-.+\.iso$/.test(f));
          if (iso) ver.files.push(buildFile({
            variant: '社区版 Desktop', arch: archLabel[a] ?? a,
            mirrorPath: dirPath + iso, names: files, dirPath,
          }));
        } catch { /* 该架构目录为空/不存在 */ }
      }
    } catch { /* 跳过 */ }
    return ver;
  }));
}

// Kali：/kali-images/kali-<年.季>/ 平铺，含 .torrent 与 SHA256SUMS
