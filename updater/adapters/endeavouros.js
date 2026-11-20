// EndeavourOS：官网下载页列出当次发布镜像及各国镜像（含国内吉大/交大/清华）

import { fetchText } from '../lib.js';

export default async function () {
  const html = await fetchText('https://endeavouros.com/download/');
  const isoM = html.match(/href="(https?:\/\/[^"]+?\/iso\/(EndeavourOS_[^"]+?\.iso))"/);
  if (!isoM) return [];
  const url = isoM[1];
  const name = isoM[2];
  const fm = name.match(/^EndeavourOS_(.+)-(.+?\.iso)$/); // 兜底名
  const cn = [...new Set([...html.matchAll(/href="(https?:\/\/(?:mirrors\.jlu\.edu\.cn|mirror\.sjtu\.edu\.cn|mirrors\.tuna\.tsinghua\.edu\.cn)\/endeavouros\/iso\/[^"]+\.iso)"/g)].map((x) => x[1]))];
  // 滚动版文件级深链隔天即 404，镜像链接改指各源 ISO 目录页（从抓到的直链截取，确保该源确实收录）
  const mirrors = [];
  const labelByHost = { 'mirrors.jlu.edu.cn': '吉林大学镜像', 'mirror.sjtu.edu.cn': '上海交大镜像', 'mirrors.tuna.tsinghua.edu.cn': '清华镜像' };
  for (const u of cn.slice(0, 3)) {
    mirrors.push({ name: labelByHost[new URL(u).hostname] ?? '国内镜像', url: u.replace(/[^/]*$/, '') });
  }
  mirrors.push({ name: '官方发布页', url: 'https://endeavouros.com/download/' });
  const dm = name.match(/-(\d{4}\.\d{2}\.\d{2})\.iso$/);
  return [{
    version: dm ? 'rolling（' + dm[1] + '）' : 'rolling',
    lts: false,
    files: [{
      variant: '默认安装镜像（在线安装）',
      arch: 'x86_64',
      // 镜像站相对路径（/endeavouros/iso/<文件>），catalog 命中时目录页链接被真实直链替换
      mirrorPath: '/endeavouros/iso/' + name,
      mirrors,
      torrent: null,
      checksumUrl: cn[0] ? cn[0].replace(/\.iso$/, '.iso.sha512sum') : null,
    }],
  }];
}



// TUXEDO OS：官方 ISO 列表页 os.tuxedocomputers.com，文件名带时间戳
