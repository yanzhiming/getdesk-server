// Bazzite：不可变游戏桌面（Fedora Atomic 基座）。ISO 仅经 Cloudflare 防护的
// download.bazzite.gg 分发（脚本无法枚举/探测文件，GitHub release 也不附 ISO 资产），
// 版本号以官方 GitHub 仓库最新 release tag 为准保持新鲜；
// 下载统一指向官方下载中心与 GitHub Releases 页面（浏览器可达）。

export default async function () {
  const res = await fetch('https://api.github.com/repos/ublue-os/bazzite/releases/latest', {
    headers: {
      'User-Agent': 'getdesk-updater/0.1 (+https://getdesk.top)',
      Accept: 'application/vnd.github+json',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const rel = await res.json();
  if (!rel?.tag_name) throw new Error('release 数据异常');
  return [
    {
      version: `rolling（${rel.tag_name}）`,
      lts: false,
      files: [
        {
          variant: '安装镜像（官方下载中心）',
          arch: 'x86_64',
          mirrors: [
            { name: '官方下载中心', url: 'https://bazzite.gg/' },
            { name: 'GitHub Releases', url: rel.html_url },
          ],
          torrent: null,
          checksumUrl: null,
        },
      ],
    },
  ];
}
