// MX Linux：官方镜像监视页 rsync-mxlinux.org/mirmon 公布的 ISO 镜像布局，
// 路径统一为 <root>/MX/Final/<Xfce|KDE|Fluxbox>/MX-<版本>_<桌面>[_ahs]_x64.iso。
// 以交大 SJTUG 镜像为准抓目录，同相对路径在多个国内镜像生成下载链接。

import { TUNA, listDir } from '../lib.js';

export default async function () {
  const EDITIONS = [
    ['Xfce', 'Xfce'], ['KDE', 'KDE Plasma'], ['Fluxbox', 'fluxbox', 'Fluxbox'],
  ];
  // 阿里云会把 ISO 302 到内网 OSS 端点，故不使用；TUNA/SJTUG 直链均验证可达
  const BASES = [
    { name: '上海交大镜像（SJTUG）', base: 'https://mirrors.sjtug.sjtu.edu.cn/mx-isos/' },
    { name: '清华镜像', base: 'https://mirrors.tuna.tsinghua.edu.cn/mxlinux-isos/' },
  ];
  // editionDir -> [isoToken, 展示名]
  const edMap = { Xfce: ['Xfce', 'Xfce'], KDE: ['KDE', 'KDE Plasma'], Fluxbox: ['fluxbox', 'Fluxbox'] };
  const byVersion = new Map(); // 版本 -> [{variant, arch, relPath}]
  for (const edDir of ['Xfce', 'KDE', 'Fluxbox']) {
    try {
      const dirPath = 'MX/Final/' + edDir + '/';
      const { files } = await listDir(BASES[0].base, dirPath);
      const [tok, label] = edMap[edDir];
      const rel = dirPath; // 相对各镜像根的路径
      for (const f of files) {
        const m = f.match(new RegExp('^MX-([\\d.]+)_' + tok + '(_ahs)?_x64\\.iso$'));
        if (!m) continue;
        const ver = m[1];
        if (!byVersion.has(ver)) byVersion.set(ver, []);
        byVersion.get(ver).push({
          variant: m[2] ? label + ' AHS（新硬件支持）' : label + ' 标准版',
          arch: 'amd64',
          relPath: rel + f,
          iso: f,
          dirPath: rel,
        });
      }
    } catch { /* 该桌面目录缺失则跳过 */ }
  }
  return [...byVersion.entries()]
    .sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }))
    .map(([ver, list]) => ({
      version: ver,
      lts: false,
      files: list.map(({ variant, arch, relPath, dirPath, iso }) => ({
        variant,
        arch,
        // 供 catalog.json 按文件名匹配合入更多国内镜像（TUNA/BFSU/ZJU/SJTUG 等）
        mirrorPath: '/mxlinux-isos/' + relPath,
        mirrors: BASES.map(({ name, base }) => ({ name, url: base + relPath })),
        torrent: null,
        checksumUrl: BASES[0].base + dirPath + iso + '.sha256',
      })),
    }));
}


// openKylin（开放麒麟）：官网下载中心的镜像项通过 download-smp.php?id= 302 指向真实 ISO
// （3.0 走 cdimage.openkylin.top，旧版/部分架构走就近镜像）。id 随官网发布中心变动，
// 新大版本/新下载项出现时需在下方补充 id（可从 os-cn.html 的 DOWNLOAD_PAGE_DATA 或 md5 页核对）。
