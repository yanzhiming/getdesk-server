// CentOS Stream：/centos-stream/<N>-stream/BaseOS/<架构>/iso/，latest 链接指向当前快照

import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const top2 = (await listDir(USTC, '/centos-stream/')).dirs
    .filter((v) => /^\d+-stream$/.test(v))
    .map((v) => v.replace('-stream', ''))
    .sort((a, b) => b - a)
    .slice(0, 2);
  const variantMap = { dvd1: 'DVD', boot: 'Boot (网络安装)' };
  return Promise.all(top2.map(async (n) => {
    const ver = { version: `${n} Stream`, lts: false, files: [] };
    for (const arch of ['x86_64', 'aarch64']) {
      try {
        const dirPath = `/centos-stream/${n}-stream/BaseOS/${arch}/iso/`;
        const { files } = await listDir(USTC, dirPath);
        for (const f of files) {
          const m = f.match(new RegExp(`^CentOS-Stream-\\d+-latest-${arch}-(dvd1|boot)\\.iso$`));
          if (m) ver.files.push(buildFile({
            variant: variantMap[m[1]], arch, mirrorPath: dirPath + f, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
    }
    return ver;
  }));
}

// Gentoo：滚动构建，/gentoo/releases/amd64/autobuilds/current-install-amd64-minimal/
