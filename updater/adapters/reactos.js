// ReactOS：开源实现的 Windows NT 兼容系统（非 Linux）。
// 官方发布在 GitHub Releases（reactos/reactos），资产为 zip 包：
//   -xxx-iso.zip  →  BootCD（安装镜像）
//   -xxx-live.zip →  LiveCD（免安装体验）
// 另提供 SourceForge 官方镜像入口。

export default async function () {
  const headers = { 'User-Agent': 'getdesk-updater/0.1 (+https://getdesk.top)', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  try {
    const res = await fetch('https://api.github.com/repos/reactos/reactos/releases?per_page=10', {
      headers, redirect: 'follow', signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) { console.warn(`⚠ reactos: GitHub HTTP ${res.status}，保留原数据`); return []; }
    const releases = await res.json();
    const out = [];
  for (const r of releases) {
    if (r.prerelease || !/-release$/.test(r.tag_name)) continue;
    const files = [];
    for (const a of r.assets) {
      if (!/\.zip$/i.test(a.name)) continue;
      const live = /-live\.zip$/i.test(a.name);
      const boot = /-iso\.zip$/i.test(a.name);
      files.push({
        variant: live ? 'LiveCD（免安装体验）' : boot ? 'BootCD（安装镜像）' : '安装镜像压缩包（含 ISO）',
        arch: 'x86',
        mirrors: [
          { name: '官方源（GitHub Releases）', url: a.browser_download_url },
          { name: '官方镜像（SourceForge）', url: 'https://sourceforge.net/projects/reactos/files/ReactOS/' },
        ],
        torrent: null,
        checksumUrl: null,
      });
    }
    if (files.length) out.push({ version: r.tag_name.replace('-release', ''), lts: false, files });
    if (out.length >= 2) break;
  }
  return out;
  } catch (e) {
    console.warn(`⚠ reactos: 抓取失败(${e.message})，保留原数据`);
    return [];
  }
}
