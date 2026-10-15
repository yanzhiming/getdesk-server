// 公共设施：网络抓取（fetch + curl 兜底）、目录列表解析、镜像源表与官方源推导、
// 下载文件构造、大版本去重。各发行版适配器（adapters/*.js）从这里导入。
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

export async function listDir(baseUrl, dirPath) {
  await sleep(DELAY_MS);
  const entries = parseEntries(await fetchText(baseUrl + dirPath));
  // 同一目录可能同时以相对/绝对 href 出现，按名字去重
  return {
    files: [...new Set(entries.filter((e) => !e.dir).map((e) => e.name))],
    dirs: [...new Set(entries.filter((e) => e.dir).map((e) => e.name))],
  };
}

// ---------- 镜像源表 ----------
// 国内镜像按“仓库根 → 收录镜像”生成下载链接（路径布局与上游一致，2026-09 逐一探测验证；
// 镜像收录变化时需人工复核此表）。以下厂商镜像经验证后不收录/部分收录：
// - 阿里云：ISO 深链 302 跳到 ECS 内网端点 mirrors.aliyuncs.com，公网用户不可达；
// - 华为云：WAF 对数据中心 IP 返回 418，链接可达性无法验证；
// - 腾讯云：仅 fedora、archlinux 的文件真实存在，其余仓库目录树不同步（根目录 200 但文件 404）；
// - 上海交大全站 302 跳转疑似停服；字节/网易收录过少。
const CN_MIRRORS = {
  ustc: { name: '中科大镜像', base: 'https://mirrors.ustc.edu.cn' },
  tuna: { name: '清华镜像', base: 'https://mirrors.tuna.tsinghua.edu.cn' },
  nju: { name: '南京大学镜像', base: 'https://mirror.nju.edu.cn' },
  zju: { name: '浙江大学镜像', base: 'https://mirrors.zju.edu.cn' },
  hit: { name: '哈工大镜像', base: 'https://mirrors.hit.edu.cn' },
  tencent: { name: '腾讯云镜像', base: 'https://mirrors.cloud.tencent.com' },
  kernel: { name: 'kernel.org（国际）', base: 'https://mirrors.edge.kernel.org' },
  leaseweb: { name: 'Leaseweb（国际）', base: 'https://mirror.leaseweb.net' },
};

const REPO_MIRRORS = [
  ['/ubuntu-releases/', ['ustc', 'tuna', 'nju', 'zju', 'hit', 'kernel', 'leaseweb']],
  ['/ubuntu-cdimage/', ['ustc', 'tuna', 'nju', 'hit']],
  ['/debian-cd/', ['ustc', 'tuna', 'nju', 'zju', 'hit']],
  ['/fedora/releases/', ['ustc', 'tuna', 'nju', 'zju', 'hit', 'tencent', 'leaseweb']],
  ['/rocky/', ['ustc', 'tuna', 'nju', 'zju', 'hit']],
  // kernel.org/Leaseweb 等不收录 Leap 安装盘目录（官方 download.opensuse.org 亦 404），只留国内镜像
  ['/opensuse/distribution/', ['ustc', 'tuna', 'nju', 'zju', 'hit', 'leaseweb']],
  // kernel.org 的 linuxmint 布局根为 /linuxmint/（官方源规则会补上），故不在此列 kernel
  ['/linuxmint-cd/', ['ustc', 'tuna', 'nju', 'hit']],
  ['/archlinux/', ['ustc', 'tuna', 'nju', 'zju', 'hit', 'tencent', 'kernel', 'leaseweb']],
  ['/deepin-cd/', ['ustc', 'tuna', 'nju', 'zju', 'hit']],
  ['/kali-images/', ['ustc', 'tuna', 'nju', 'zju', 'hit']],
  ['/centos-stream/', ['ustc', 'tuna', 'nju', 'hit']],
  ['/gentoo/releases/', ['ustc', 'tuna', 'nju', 'zju', 'hit', 'kernel', 'leaseweb']],
  ['/mageia/', ['kernel']],
];

export function cnMirrorsFor(mirrorPath) {
  for (const [prefix, keys] of REPO_MIRRORS) {
    if (mirrorPath.startsWith(prefix)) {
      return keys.map((k) => ({ name: CN_MIRRORS[k].name, url: CN_MIRRORS[k].base + mirrorPath }));
    }
  }
  return [];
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
    mirrors: mirrors ?? cnMirrorsFor(mirrorPath),
    torrent: torrent ? USTC + dirPath + torrent : null,
    checksumUrl: checksum ? USTC + dirPath + checksum.split('/').pop() : null,
  };
}

// 大版本去重后取最新：['13.6.0','12.9.0','13.5.0'] -> ['13.6.0','12.9.0']
export function top2ByMajor(versions) {
  const byMajor = new Map();
  for (const v of versions) {
    const major = v.split('.').slice(0, 2).join('.');
    if (!byMajor.has(major) || v > byMajor.get(major)) byMajor.set(major, v);
  }
  return [...byMajor.values()].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).slice(0, 2);
}
