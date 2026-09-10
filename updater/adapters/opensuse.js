// openSUSE：Leap（中科大，稳定版）+ Tumbleweed（官方源，滚动版）

import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  async function leap() {
    const releases = (await listDir(USTC, '/opensuse/distribution/leap/')).dirs
      .filter((v) => /^\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .slice(0, 2);
    return Promise.all(releases.map(async (v) => {
      const ver = { version: v, lts: false, edition: 'Leap（稳定版）', files: [] };
      try {
        const dirPath = `/opensuse/distribution/leap/${v}/iso/`;
        const { files } = await listDir(USTC, dirPath);
        for (const f of files) {
          // Leap 15.x: openSUSE-Leap-15.6-DVD-x86_64-Media.iso
          let m = f.match(/^openSUSE-Leap-[\d.]+-DVD-(x86_64|aarch64)-Media\.iso$/);
          if (m) { ver.files.push(buildFile({ variant: 'DVD', arch: m[1], mirrorPath: dirPath + f, names: files, dirPath })); continue; }
          // Leap 16.x 新命名: Leap-16.x-offline-installer-x86_64.install.iso
          m = f.match(/^Leap-[\d.]+-(offline|online)-installer-(x86_64|aarch64)\.install\.iso$/);
          if (m) ver.files.push(buildFile({
            variant: m[1] === 'offline' ? '完整离线安装' : '网络安装',
            arch: m[2], mirrorPath: dirPath + f, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
      return ver;
    }));
  }

  async function tumbleweed() {
    const TW = 'https://download.opensuse.org';
    const dirPath = '/tumbleweed/iso/';
    const { files } = await listDir(TW, dirPath);
    const variantMap = {
      DVD: 'DVD 完整安装', NET: '网络安装 (NET)',
      'KDE-Live': 'Live (KDE Plasma)', 'GNOME-Live': 'Live (GNOME)', 'XFCE-Live': 'Live (XFCE)',
    };
    return [{
      version: 'Tumbleweed (rolling)',
      lts: false,
      edition: 'Tumbleweed（滚动版）',
      files: files
        .map((f) => f.match(/^openSUSE-Tumbleweed-(DVD|NET|KDE-Live|GNOME-Live|XFCE-Live)-(x86_64|aarch64)(?:-Current)?\.iso$/))
        .filter(Boolean)
        .map((m) => buildFile({
          variant: variantMap[m[1]], arch: m[2],
          mirrorPath: dirPath + m.input, names: files, dirPath,
          mirrors: [{ name: '官方源', url: TW + dirPath + m.input }],
        })),
    }];
  }

  const [leapVersions, tw] = await Promise.all([leap(), tumbleweed()]);
  return [...leapVersions, ...tw];
}

// Mageia：kernel.org 镜像，iso/<版本>/<版本目录>/ 内单 ISO
