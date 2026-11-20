// 公共设施：网络抓取（fetch + curl 兜底）、目录列表解析（发现源故障转移）、
// 官方源 URL 推导、下载文件构造、大版本去重。各发行版适配器（adapters/*.js）从这里导入。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const execFileAsync = promisify(execFile);

export const USTC = 'https://mirrors.ustc.edu.cn';
export const TUNA = 'https://mirrors.tuna.tsinghua.edu.cn';
const DELAY_MS = 300;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function curlText(url) {
  return execFileAsync('curl', ['-s', '-L', '--max-time', '25', url], { timeout: 30000 })
    .then(({ stdout }) => stdout);
}

export async function fetchText(url, headers) {
  // 本机直连部分海外源（如 cdimage.debian.org）会超时，curl 可达时兜底
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'getdesk-updater/0.1 (+https://getdesk.top)', ...(headers || {}) },
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) return res.text();
    throw new Error(`HTTP ${res.status} ${url}`);
  } catch (e) {
    try {
      const text = await curlText(url);
      if (text) return text;
      throw e;
    } catch {
      throw e;
    }
  }
}

// 从目录列表 HTML 提取条目：目录以尾斜杠判断（须在截取名字前判断原始 href）
function parseEntries(html) {
  return [...html.matchAll(/href="([^"?#]+)"/g)]
    .map((m) => ({ raw: m[1], name: m[1].split('/').filter(Boolean).pop() }))
    .filter(({ raw, name }) =>
      name && name !== '..' && !raw.startsWith('http') &&
      !/\.(js|css|png|xml|ico|html?)$/i.test(name))
    .map(({ raw, name }) => ({ name, dir: raw.endsWith('/') }));
}

// 发现源故障转移：USTC 抓取失败时依次尝试 TUNA、NJU（目录布局与 USTC 一致），
// 任一源成功即用，避免发现源单点故障导致当天静默保留旧数据
const DISCOVERY_FALLBACK_BASES = [TUNA, 'https://mirror.nju.edu.cn'];

export async function listDir(baseUrl, dirPath) {
  const bases = baseUrl === USTC ? [baseUrl, ...DISCOVERY_FALLBACK_BASES] : [baseUrl];
  let lastErr;
  for (const base of bases) {
    try {
      await sleep(DELAY_MS);
      const entries = parseEntries(await fetchText(base + dirPath));
      // 同一目录可能同时以相对/绝对 href 出现，按名字去重
      return {
        files: [...new Set(entries.filter((e) => !e.dir).map((e) => e.name))],
        dirs: [...new Set(entries.filter((e) => e.dir).map((e) => e.name))],
      };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

// 官方源：由 mirrorPath 推导官方 URL，更新时 HEAD 校验，仅保留可达链接
const OFFICIAL_BUILDERS = [
  ['/ubuntu-releases/', (p) => {
    const m = p.match(/^\/ubuntu-releases\/(\d{2}\.\d{2})(?:\.\d+)?\/(.+)$/);
    return m && `https://releases.ubuntu.com/${m[1]}/${m[2]}`;
  }],
  ['/ubuntu-cdimage/', (p) => p.replace('/ubuntu-cdimage', 'https://cdimage.ubuntu.com')],
  // Debian：当前版走 cdimage.debian.org，归档路径走 cdimage 归档（与镜像同构）；
  // 上一大版本已在 debian() 内附“官方归档”入口，此处 URL 相同会被去重跳过
  ['/debian-cd/', (p) => 'https://cdimage.debian.org' + p],
  ['/cdimage/archive/', (p) => 'https://cdimage.debian.org' + p],
  // Fedora：官方发布目录（旧版本亦长期保留于 dl.fedoraproject.org）
  ['/fedora/releases/', (p) => p.replace('/fedora/releases/', 'https://dl.fedoraproject.org/pub/fedora/linux/releases/')],
  // Linux Mint LMDE 产品线（/debian/），官方镜像站 kernel.org 有同路径收录
  ['/linuxmint-cd/debian/', (p) => p.replace('/linuxmint-cd/debian/', 'https://mirrors.edge.kernel.org/linuxmint/debian/')],
  ['/rocky/', (p) => p.replace('/rocky/', 'https://download.rockylinux.org/pub/rocky/')],
  ['/opensuse/distribution/', (p) => p.replace('/opensuse/distribution/', 'https://download.opensuse.org/distribution/')],
  ['/linuxmint-cd/stable/', (p) => p.replace('/linuxmint-cd/stable/', 'https://mirrors.edge.kernel.org/linuxmint/stable/')],
  ['/archlinux/', (p) => p.replace('/archlinux', 'https://geo.mirror.pkgbuild.com')],
  ['/deepin-cd/', (p) => p.replace('/deepin-cd/', 'https://cdimage.deepin.com/')],
  ['/kali-images/', (p) => p.replace('/kali-images', 'https://cdimage.kali.org')],
  ['/almalinux/', (p) => p.replace('/almalinux/', 'https://repo.almalinux.org/almalinux/')],
  ['/centos-stream/', (p) => p.replace('/centos-stream/', 'https://mirror.stream.centos.org/')],
  ['/gentoo/releases/', (p) => p.replace('/gentoo/', 'https://distfiles.gentoo.org/')],
  ['/tumbleweed/', (p) => 'https://download.opensuse.org' + p],
  ['/neon/', (p) => 'https://files.kde.org' + p],
  // NixOS：官方通道 CDN 与镜像同构（nixos-images/ 前缀对应 channels 域名）
  ['/nixos-images/', (p) => 'https://channels.nixos.org/' + p.replace(/^\/nixos-images\//, '')],
  // Void Linux：官方 repo-default 跳转源与镜像目录布局一致（镜像站多一层 voidlinux/ 前缀）
  ['/voidlinux/', (p) => 'https://repo-default.voidlinux.org' + p.replace(/^\/voidlinux/, '')],
  // CachyOS：官方 CDN 与镜像同构
  ['/cachyos/ISO/', (p) => 'https://cdn77.cachyos.org' + p.replace(/^\/cachyos\//, '/')],
];

export function officialUrlFor(mirrorPath) {
  for (const [prefix, build] of OFFICIAL_BUILDERS) {
    if (mirrorPath.startsWith(prefix)) return build(mirrorPath);
  }
  return null;
}

export async function headOk(url) {
  try {
    const { stdout } = await execFileAsync(
      'curl', ['-s', '-I', '-L', '--max-time', '12', '-o', '/dev/null', '-w', '%{http_code}', url],
      { timeout: 15000 }
    );
    return stdout.trim() === '200';
  } catch {
    return false;
  }
}

export function buildFile({ variant, arch, mirrorPath, names, dirPath, mirrors }) {
  const isoName = mirrorPath.split('/').pop();
  const torrent = names.find((n) => n === `${isoName}.torrent`);
  const checksum = names.find((n) =>
    /^(sha256sums?(\.txt)?|sha512sums?(\.txt)?|md5sums?(\.txt)?|checksum)$/i.test(n) ||
    /\.sha256$/i.test(n) || /\.md5$/i.test(n) || /CHECKSUM$/.test(n) ||
    /checksums?[-_]sha256.*\.txt$/i.test(n));
  return {
    variant,
    arch,
    mirrorPath,
    // 镜像链接由 mirrors-merge.js 从 catalog 合入；此处默认空，官方源兜底在 update-versions.js
    mirrors: mirrors ?? [],
    // torrent/校验值先按发现源(USTC)拼接，随后由 mirrors-merge.js 重定向到真实可用源
    torrent: torrent ? USTC + dirPath + torrent : null,
    checksumUrl: checksum ? USTC + dirPath + checksum.split('/').pop() : null,
  };
}

// 数值感知的版本比较：按 . 分段比较数字，避免 "9.9" > "9.10" 这类字符串误判
function compareNumeric(a, b) {
  const pa = String(a).split('.');
  const pb = String(b).split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = Number(pa[i] ?? 0);
    const nb = Number(pb[i] ?? 0);
    if (Number.isNaN(na) || Number.isNaN(nb)) {
      const sa = pa[i] ?? '';
      const sb = pb[i] ?? '';
      if (sa !== sb) return sa < sb ? -1 : 1;
      continue;
    }
    if (na !== nb) return na - nb;
  }
  return 0;
}

// 大版本（前两段）去重后取最新：['26.10','26.04.1','25.10'] -> ['26.10','26.04.1']；
// 数值感知比较，"9.10" > "9.9" 不再依赖字符串比较排错
export function top2ByMajor(versions) {
  const byMajor = new Map();
  for (const v of versions) {
    const major = v.split('.').slice(0, 2).join('.');
    if (!byMajor.has(major) || compareNumeric(v, byMajor.get(major)) > 0) byMajor.set(major, v);
  }
  return [...byMajor.values()].sort((a, b) => compareNumeric(b, a)).slice(0, 2);
}
