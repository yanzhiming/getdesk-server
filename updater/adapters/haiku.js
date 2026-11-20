// Haiku（BeOS 兼容的开源桌面系统）：以哈工大镜像为准抓取发布目录，
// 国内镜像链接由 mirrors-merge.js 从 catalog 合入（镜像名与 catalog 的展示名对齐，
// 合入时同名的镜像站目录页链接会被真实直链替换）；
// 国际镜像路径模板各不相同，逐个 HEAD 校验后收录。
import { fetchText, listDir, headOk } from '../lib.js';

const HIT = 'https://mirrors.hit.edu.cn/haiku/';
// 国际镜像（路径模板各不相同），运行时逐个校验可达性
const MIRRORS = [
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
      // 国内镜像（哈工大/南大等）走 catalog 合入；此处仅收录 HEAD 验证过的国际镜像
      const mirrors = [{ name: '哈工大镜像', url: HIT + ver + '/' + iso }];
      for (const m of MIRRORS) {
        const url = m.base + m.path(ver, iso);
        if (await headOk(url)) mirrors.push({ name: m.name, url });
      }
      const torrentName = 'haiku-' + ver + '-' + token + '.torrent';
      list.push({
        variant: label,
        arch: token === 'x86_64' ? 'x86_64' : 'x86',
        // 镜像站相对路径（/haiku/<版本>/<文件>），供 catalog 合入使用
        mirrorPath: '/haiku/' + ver + '/' + iso,
        mirrors,
        fallbackUrl: 'https://www.haiku-os.org/get-haiku/',
        torrent: files.includes(torrentName) ? HIT + ver + '/' + torrentName : null,
        checksumUrl: HIT + ver + '/' + iso + '.sha256',
      });
    }
    if (list.length) out.push({ version: ver, lts: false, files: list });
  }
  return out;
}
