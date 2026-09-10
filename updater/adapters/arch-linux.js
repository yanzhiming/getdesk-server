import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const dirPath = '/archlinux/iso/latest/';
  const { files } = await listDir(USTC, dirPath);
  const iso = files.find((f) => f === 'archlinux-x86_64.iso');
  return [{
    version: 'rolling (latest)',
    lts: false,
    files: iso ? [buildFile({ variant: 'ISO', arch: 'x86_64', mirrorPath: dirPath + iso, names: files, dirPath })] : [],
  }];
}

// deepin：/deepin-cd/releases/<版本>/<架构>/deepin-desktop-community-*.iso
