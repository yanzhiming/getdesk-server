// GhostBSD：官方下载服务器目录列表（基于 FreeBSD 的桌面系统，
// MATE / XFCE / Gershwin 三桌面，均含种子与 SHA256）
import { listDir } from '../lib.js';

const BASE = 'https://download.ghostbsd.org';
const VARIANTS = [['', 'MATE 桌面'], ['-XFCE', 'XFCE 桌面'], ['-GERSHWIN', 'Gershwin 桌面']];

export default async function () {
  const dirs = (await listDir(BASE, '/releases/amd64/')).dirs
    .filter((d) => /^[\d.]+-R/.test(d))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .slice(0, 2);
  return Promise.all(dirs.map(async (v) => {
    const dirPath = `/releases/amd64/${v}/`;
    const { files } = await listDir(BASE, dirPath);
    const ver = { version: v, lts: false, files: [] };
    for (const [suffix, label] of VARIANTS) {
      const iso = `GhostBSD-${v}${suffix}.iso`;
      if (!files.includes(iso)) continue;
      ver.files.push({
        variant: label,
        arch: 'amd64',
        mirrors: [
          { name: '官方源', url: BASE + dirPath + iso },
          { name: '官方镜像（法国）', url: 'https://download.fr.ghostbsd.org' + dirPath + iso },
        ],
        torrent: BASE + dirPath + iso + '.torrent',
        checksumUrl: BASE + dirPath + iso + '.sha256',
      });
    }
    return ver;
  }));
}
