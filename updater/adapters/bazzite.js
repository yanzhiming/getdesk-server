// Bazzite：不可变游戏桌面（Fedora Atomic 基座）。ISO 仅经 Cloudflare 防护的
// download.bazzite.gg 分发（脚本无法枚举/探测文件，GitHub release 也不附 ISO 资产），
// 版本号以官方 GitHub 仓库最新 release tag 为准保持新鲜；
// 下载统一指向官方下载中心与 GitHub Releases 页面（浏览器可达）。

import { fetchText } from '../lib.js';

export default async function () {
  const headers = { 'User-Agent': 'getdesk-updater/0.1 (+https://getdesk.top)', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  try {
    // fetchText 提供「直连 + curl 兜底」，GitHub 国内偶发不可达时仍能拿到数据；
    // 任何失败都返回 []，由主流程「未发现文件，保留原数据」兜底，不中断其它发行版更新
    const text = await fetchText('https://api.github.com/repos/ublue-os/bazzite/releases/latest', headers);
    const rel = JSON.parse(text);
    if (!rel?.tag_name) { console.warn('⚠ bazzite: release 数据异常，保留原数据'); return []; }
    return [{
      version: `rolling（${rel.tag_name}）`,
      lts: false,
      files: [{
        variant: '安装镜像（官方下载中心）',
        arch: 'x86_64',
        mirrors: [
          { name: '官方下载中心', url: 'https://bazzite.gg/' },
          { name: 'GitHub Releases', url: rel.html_url },
        ],
        torrent: null,
        checksumUrl: null,
      }],
    }];
  } catch (e) {
    console.warn(`⚠ bazzite: 抓取失败(${e.message})，保留原数据`);
    return [];
  }
}
