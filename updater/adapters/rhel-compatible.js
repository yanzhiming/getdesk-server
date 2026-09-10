// RHEL 兼容系（Rocky Linux / AlmaLinux）共享适配器工厂


import { listDir, buildFile } from '../lib.js';

export async function rhelCompatible(root, labels, base) {
  const top2 = (await listDir(base, `/${root}/`)).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: true, files: [] };
    for (const arch of ['x86_64', 'aarch64']) {
      try {
        const dirPath = `/${root}/${v}/isos/${arch}/`;
        const { files } = await listDir(base, dirPath);
        for (const [key, label] of Object.entries(labels)) {
          const iso = files.find((f) => new RegExp(`-${key}(1)?\\.iso$`).test(f) && !f.includes('latest'));
          if (iso) ver.files.push(buildFile({
            variant: label, arch, mirrorPath: dirPath + iso, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
    }
    return ver;
  }));
}

// openSUSE：Leap（中科大，稳定版）+ Tumbleweed（官方源，滚动版）
