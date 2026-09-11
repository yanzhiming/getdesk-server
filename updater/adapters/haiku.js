// Haiku（BeOS 兼容的开源桌面系统）：以哈工大镜像为准抓取发布目录，
// 官方镜像清单中的其它站点按同路径逐个 HEAD 校验后一并收录。
import { fetchText, listDir, headOk } from '../lib.js';

const HIT = 'https://mirrors.hit.edu.cn/haiku/';
// 官方镜像（路径模板各不相同），运行时逐个校验可达性
const MIRRORS = [
  { name: '哈尔滨工业大学镜像', base: HIT, path: (v, f) => 'haiku/' + v + '/' + f },
  { name: 'OSUOSL（国际）', base: 'https://ftp.osuosl.org/pub/', path: (v, f) => 'haiku/' + v + '/' + f },
  { name: 'RIT（国际）', base: 'https://mirrors.rit.edu/', path: (v, f) => 'haiku/' + v + '/' + f },
  { name: 'AARNet（国际）', base: 'https://mirror.aarnet.edu.au/pub/', path: (v, f) => 'haiku/' + v + '/' + f },
  { name: 'tnonline（国际）', base: 'https://mirrors.tnonline.net/', path: (v, f) => 'haiku/haiku-release/' + v + '/' + f },
  { name: 'TrueNetwork（国际）', base: 'https://mirror.truenetwork.ru/', path: (v, f) => 'haiku/release/' + v + '/' + f },
];

export default async function () {
  const releases = (await listDir(HIT, '/')).dirs
    .filter((d) => /^r1(?:beta|alpha)\d+(?:\.\d+)?$/.test(d))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .slice(0, 2);
  const out = [];
  for (const ver of releases) {
    const { files } = await listDir(HIT, '/' + ver + '/');
    const variants = [
      ['x86_64', 'Anyboot（64 位）'],
      ['x86_gcc2h', 'Anyboot（32 位 gcc2h）'],
    ];
    const list = [];
    for (const [token, label] of variants) {
      const iso = 'haiku-' + ver + '-' + token + '-anyboot.iso';
      if (!files.includes(iso)) continue;
      const mirrors = [];
      for (const m of MIRRORS) {
        const url = m.base + m.path(ver, iso);
        if (m.base === HIT || (await headOk(url))) mirrors.push({ name: m.name, url });
      }
      const torrentName = 'haiku-' + ver + '-' + token + '.torrent';
      list.push({
        variant: label,
        arch: token === 'x86_64' ? 'x86_64' : 'x86',
        mirrors,
        torrent: files.includes(torrentName) ? HIT + ver + '/' + torrentName : null,
        checksumUrl: HIT + ver + '/' + iso + '.sha256',
      });
    }
    if (list.length) out.push({ version: ver, lts: false, files: list });
  }
  return out;
}
