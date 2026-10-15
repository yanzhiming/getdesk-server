// Vanilla OS：GitHub Releases（跳过 rc/beta；兼容新旧资产命名）


export default async function () {
  const headers = { 'User-Agent': 'getdesk-updater/0.1 (+https://getdesk.top)', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  try {
    const res = await fetch('https://api.github.com/repos/Vanilla-OS/os/releases?per_page=15', {
      headers, redirect: 'follow', signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) { console.warn(`⚠ vanilla-os: GitHub HTTP ${res.status}，保留原数据`); return []; }
    const releases = await res.json();
    const out = [];
  for (const r of releases) {
    if (/rc|beta|alpha/i.test(r.tag_name)) continue;
    const files = [];
    for (const a of r.assets) {
      // 新格式: Vanilla-OS-3-stable-amd64.20260828.iso；旧格式: VanillaOS-22.10-all.20230226.iso
      const m = a.name.match(/^Vanilla-OS-[\d.]+-stable-(amd64|arm64)\.[\d.]+\.iso$/)
        ?? a.name.match(/^VanillaOS-[\d.]+-all\.[\d.]+\.iso$/);
      if (m) files.push({
        variant: '安装镜像',
        arch: m[1] ?? 'amd64',
        mirrors: [{ name: 'GitHub Releases（官方）', url: a.browser_download_url }],
        torrent: null,
        checksumUrl: r.assets.find((x) => x.name === a.name.replace('.iso', '.sha256.txt'))?.browser_download_url ?? null,
      });
    }
    if (files.length) out.push({ version: r.tag_name, lts: false, files });
    if (out.length >= 2) break;
  }
  return out;
  } catch (e) {
    console.warn(`⚠ vanilla-os: 抓取失败(${e.message})，保留原数据`);
    return [];
  }
}

// Linux Mint：一个发行版两条产品线——主线（/stable/，基于 Ubuntu）与 LMDE（/debian/，基于 Debian）
