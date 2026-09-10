// 自动更新脚本：抓取镜像站公开目录列表，发现每个发行版最新两个稳定版本及其 ISO。
// 防限流策略：抓取源固定用中科大(USTC)（almalinux 例外用清华），
// 每个目录只请求一次、请求间隔 300ms；清华/官方下载链接直接按同路径生成，不做探测。
// 抓取失败保留原有数据。用法：npm run update
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, '../data/distros.json');

const USTC = 'https://mirrors.ustc.edu.cn';
const TUNA = 'https://mirrors.tuna.tsinghua.edu.cn';
const DELAY_MS = 300;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function curlText(url) {
  return execFileAsync('curl', ['-s', '-L', '--max-time', '25', url], { timeout: 30000 })
    .then(({ stdout }) => stdout);
}

async function fetchText(url) {
  // 本机直连部分海外源（如 cdimage.debian.org）会超时，curl 可达时兜底
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'getdesk-updater/0.1 (+https://getdesk.top)' },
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

async function listDir(baseUrl, dirPath) {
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

function cnMirrorsFor(mirrorPath) {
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

function officialUrlFor(mirrorPath) {
  for (const [prefix, build] of OFFICIAL_BUILDERS) {
    if (mirrorPath.startsWith(prefix)) return build(mirrorPath);
  }
  return null;
}

async function headOk(url) {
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

function buildFile({ variant, arch, mirrorPath, names, dirPath, mirrors }) {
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
function top2ByMajor(versions) {
  const byMajor = new Map();
  for (const v of versions) {
    const major = v.split('.').slice(0, 2).join('.');
    if (!byMajor.has(major) || v > byMajor.get(major)) byMajor.set(major, v);
  }
  return [...byMajor.values()].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).slice(0, 2);
}

// ---------- 各发行版适配器 ----------

async function ubuntu() {
  const top2 = top2ByMajor((await listDir(USTC, '/ubuntu-releases/')).dirs
    .filter((v) => /^\d{2}\.\d{2}(\.\d+)?$/.test(v)));
  const main = await Promise.all(top2.map(async (v) => {
    const dirPath = `/ubuntu-releases/${v}/`;
    const { files } = await listDir(USTC, dirPath);
    const ver = { version: v, lts: /\d+[02468]\.04/.test(v), edition: '主线版（GNOME 桌面）', files: [] };
    // 目录里可能同时有原始版与点版本 ISO（26.04 与 26.04.1），每个架构只保留文件名最新的
    const byArch = new Map();
    for (const f of files) {
      const m = f.match(/^ubuntu-[\d.]+-desktop-(amd64|arm64)\.iso$/);
      if (m && (!byArch.has(m[1]) || f > byArch.get(m[1]))) byArch.set(m[1], f);
    }
    for (const [arch, f] of byArch) {
      ver.files.push(buildFile({ variant: 'Desktop', arch, mirrorPath: dirPath + f, names: files, dirPath }));
    }
    return ver;
  }));

  // 官方风味版：/ubuntu-cdimage/<flavor>/releases/<版本>/release/
  // （26.10 等未发布版本目录只有 snapshot-N/ 快照，ISO 正则不匹配会被自然跳过）
  const flavors = [
    ['kubuntu', 'Kubuntu（KDE Plasma）'],
    ['xubuntu', 'Xubuntu（XFCE）'],
    ['lubuntu', 'Lubuntu（LXQt 轻量）'],
    ['ubuntukylin', '优麒麟（Ubuntu Kylin）'],
    ['ubuntu-budgie', 'Ubuntu Budgie（Budgie 桌面）'],
    ['ubuntu-mate', 'Ubuntu MATE（MATE 桌面）'],
    ['ubuntustudio', 'Ubuntu Studio（创作·KDE Plasma）'],
    ['ubuntucinnamon', 'Ubuntu Cinnamon（Cinnamon 桌面）'],
    ['ubuntu-unity', 'Ubuntu Unity（Unity 桌面）'],
    ['edubuntu', 'Edubuntu（教育版·GNOME）'],
  ];
  // 顺序抓取 + 失败重试：并发请求尖峰易触发镜像站限流，导致风味版静默丢失
  const flavorVersions = [];
  for (const [dir, label] of flavors) {
    try {
      const top = top2ByMajor((await listDir(USTC, `/ubuntu-cdimage/${dir}/releases/`)).dirs
        .filter((v) => /^\d{2}\.\d{2}(\.\d+)?$/.test(v)));
      for (const v of top) {
        const dirPath = `/ubuntu-cdimage/${dir}/releases/${v}/release/`;
        let files;
        try {
          ({ files } = await listDir(USTC, dirPath));
        } catch {
          await sleep(1500);
          ({ files } = await listDir(USTC, dirPath));
        }
        // 目录里可能同时有原始版与点版本（26.04 与 26.04.1），取最新的
        const iso = files.filter((f) => new RegExp(`^${dir}-[\\d.]+-desktop-amd64\\.iso$`).test(f)).sort().pop();
        if (!iso) continue;
        flavorVersions.push({
          // 版本号以实际选中的 ISO 文件名为准（目录名可能是原始版号）
          version: iso.match(/-([\d.]+)-desktop/)[1], lts: /\d+[02468]\.04/.test(v), edition: label,
          files: [buildFile({ variant: 'Desktop', arch: 'amd64', mirrorPath: dirPath + iso, names: files, dirPath })],
        });
      }
    } catch (e) {
      console.warn(`⚠ ubuntu 风味版 ${dir}: 抓取失败(${e.message})，本次跳过`);
    }
  }

  return [...main, ...flavorVersions.filter(Boolean)];
}

async function debian() {
  // 最新版：中科大 debian-cd（安装盘 + live 盘两个目录）
  // 上一大版本：国内镜像不保留，走官方归档 cdimage.debian.org（node 直连失败时 curl 兜底）
  const versions = [];
  {
    const root = '/debian-cd/';
    const dirs = (await listDir(USTC, root)).dirs.filter((v) => /^\d+\.\d+\.\d+$/.test(v));
    const newest = top2ByMajor(dirs)[0];
    if (newest) {
      const ver = { version: newest.split('.').slice(0, 2).join('.'), lts: true, files: [] };
      for (const [sub, variant, arch] of [
        [`/${newest}/amd64/iso-cd/`, 'DVD (netinst 推荐)', 'amd64'],
        [`/${newest}/arm64/iso-cd/`, 'DVD (netinst 推荐)', 'arm64'],
        [`/${newest}/amd64/iso-dvd/`, 'DVD (完整 DVD-1)', 'amd64'],
      ]) {
        try {
          const dirPath = root + sub.slice(1);
          const { files } = await listDir(USTC, dirPath);
          const iso = files.find((f) => /netinst\.iso$|DVD-1\.iso$/.test(f));
          if (iso) ver.files.push(buildFile({ variant, arch, mirrorPath: dirPath + iso, names: files, dirPath }));
        } catch { /* 目录不存在则跳过 */ }
      }
      try {
        const dirPath = `${root}${newest}-live/amd64/iso-hybrid/`;
        const { files } = await listDir(USTC, dirPath);
        // 文件名格式: debian-live-13.6.0-amd64-gnome.iso（架构在前、桌面在后）
        for (const [desk, label] of [
          ['gnome', 'GNOME'], ['kde', 'KDE Plasma'], ['xfce', 'XFCE'],
          ['cinnamon', 'Cinnamon'], ['mate', 'MATE'],
        ]) {
          const iso = files.find((f) => f.endsWith(`-amd64-${desk}.iso`));
          if (iso) ver.files.push(buildFile({
            variant: `Live (${label} 桌面)`, arch: 'amd64',
            mirrorPath: dirPath + iso, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
      versions.push(ver);
    }
  }
  {
    const base = 'https://cdimage.debian.org';
    const root = '/cdimage/archive/';
    try {
      const dirs = (await listDir(base, root)).dirs.filter((v) => /^\d+\.\d+\.\d+$/.test(v));
      // 归档里也存着当前大版本的旧小版本（13.0~13.5），要排除已收录的大版本后取最高
      const taken = new Set(versions.map((x) => x.version.split('.')[0]));
      const prev = dirs
        .filter((v) => !taken.has(v.split('.')[0]))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
      if (prev) {
        const ver = { version: prev.split('.').slice(0, 2).join('.'), lts: true, files: [] };
        for (const [sub, variant, arch] of [
          [`/${prev}/amd64/iso-cd/`, 'DVD (netinst 推荐)', 'amd64'],
          [`/${prev}/arm64/iso-cd/`, 'DVD (netinst 推荐)', 'arm64'],
          [`/${prev}/amd64/iso-dvd/`, 'DVD (完整 DVD-1)', 'amd64'],
        ]) {
          try {
            const dirPath = root + sub.slice(1);
            const { files } = await listDir(base, dirPath);
            const iso = files.find((f) => /netinst\.iso$|DVD-1\.iso$/.test(f));
            if (iso) ver.files.push(buildFile({
              variant, arch, mirrorPath: dirPath + iso, names: files, dirPath,
              mirrors: [{ name: '官方归档', url: base + dirPath + iso }],
            }));
          } catch { /* 目录不存在则跳过 */ }
        }
        if (ver.files.length) versions.push(ver);
      }
    } catch (e) {
      console.warn(`  debian 归档抓取失败: ${e.message}`);
    }
  }
  return versions;
}

async function fedora() {
  const top2 = (await listDir(USTC, '/fedora/releases/')).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  // spin/原子版 -> [展示名, 抓取的架构列表]（控制请求总数；桌面站不收录 Server）
  const variantDefs = [
    ['Workstation', 'Workstation', ['x86_64', 'aarch64']],
    ['KDE', 'KDE Plasma', ['x86_64']],
    // 原子桌面（不可变）版
    ['Silverblue', 'Silverblue（原子·GNOME）', ['x86_64']],
    ['Kinoite', 'Kinoite（原子·KDE Plasma）', ['x86_64']],
    ['Sericea', 'Sericea（原子·Sway）', ['x86_64']],
    ['Onyx', 'Onyx（原子·Budgie）', ['x86_64']],
    ['COSMIC-Atomic', 'COSMIC Atomic（原子·COSMIC）', ['x86_64']],
  ];
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    for (const [dir, label, arches] of variantDefs) {
      for (const arch of arches) {
        try {
          const dirPath = `/fedora/releases/${v}/${dir}/${arch}/iso/`;
          const { files } = await listDir(USTC, dirPath);
          const iso = files.find((f) => f.endsWith('.iso') && !/netinst/i.test(f));
          if (iso) ver.files.push(buildFile({ variant: label, arch, mirrorPath: dirPath + iso, names: files, dirPath }));
        } catch { /* 该 spin 无此架构则跳过 */ }
      }
    }
    return ver;
  }));
}

async function rhelCompatible(root, labels, base) {
  const top2 = (await listDir(base, `/${root}/`)).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: true, files: [] };
    for (const arch of ['x86_64', 'aarch64']) {
      try {
        const dirPath = `/${root}/${v}/isos/${arch}/`;
        const { files } = await listDir(base, dirPath);
        for (const [key, label] of Object.entries(labels)) {
          const iso = files.find((f) => new RegExp(`-${key}(1)?\\.iso$`).test(f) && !f.includes('latest'));
          if (iso) ver.files.push(buildFile({
            variant: label, arch, mirrorPath: dirPath + iso, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
    }
    return ver;
  }));
}

// openSUSE：Leap（中科大，稳定版）+ Tumbleweed（官方源，滚动版）
async function openSuse() {
  async function leap() {
    const releases = (await listDir(USTC, '/opensuse/distribution/leap/')).dirs
      .filter((v) => /^\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .slice(0, 2);
    return Promise.all(releases.map(async (v) => {
      const ver = { version: v, lts: false, edition: 'Leap（稳定版）', files: [] };
      try {
        const dirPath = `/opensuse/distribution/leap/${v}/iso/`;
        const { files } = await listDir(USTC, dirPath);
        for (const f of files) {
          // Leap 15.x: openSUSE-Leap-15.6-DVD-x86_64-Media.iso
          let m = f.match(/^openSUSE-Leap-[\d.]+-DVD-(x86_64|aarch64)-Media\.iso$/);
          if (m) { ver.files.push(buildFile({ variant: 'DVD', arch: m[1], mirrorPath: dirPath + f, names: files, dirPath })); continue; }
          // Leap 16.x 新命名: Leap-16.x-offline-installer-x86_64.install.iso
          m = f.match(/^Leap-[\d.]+-(offline|online)-installer-(x86_64|aarch64)\.install\.iso$/);
          if (m) ver.files.push(buildFile({
            variant: m[1] === 'offline' ? '完整离线安装' : '网络安装',
            arch: m[2], mirrorPath: dirPath + f, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
      return ver;
    }));
  }

  async function tumbleweed() {
    const TW = 'https://download.opensuse.org';
    const dirPath = '/tumbleweed/iso/';
    const { files } = await listDir(TW, dirPath);
    const variantMap = {
      DVD: 'DVD 完整安装', NET: '网络安装 (NET)',
      'KDE-Live': 'Live (KDE Plasma)', 'GNOME-Live': 'Live (GNOME)', 'XFCE-Live': 'Live (XFCE)',
    };
    return [{
      version: 'Tumbleweed (rolling)',
      lts: false,
      edition: 'Tumbleweed（滚动版）',
      files: files
        .map((f) => f.match(/^openSUSE-Tumbleweed-(DVD|NET|KDE-Live|GNOME-Live|XFCE-Live)-(x86_64|aarch64)(?:-Current)?\.iso$/))
        .filter(Boolean)
        .map((m) => buildFile({
          variant: variantMap[m[1]], arch: m[2],
          mirrorPath: dirPath + m.input, names: files, dirPath,
          mirrors: [{ name: '官方源', url: TW + dirPath + m.input }],
        })),
    }];
  }

  const [leapVersions, tw] = await Promise.all([leap(), tumbleweed()]);
  return [...leapVersions, ...tw];
}

// Mageia：kernel.org 镜像，iso/<版本>/<版本目录>/ 内单 ISO
async function mageia() {
  const KERNEL = 'https://mirrors.edge.kernel.org';
  const top2 = (await listDir(KERNEL, '/mageia/iso/')).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  const labelMap = {
    '': '经典安装 DVD', 'Live-GNOME': 'Live (GNOME)', 'Live-Plasma': 'Live (KDE Plasma)', 'Live-Xfce': 'Live (XFCE)',
  };
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    try {
      const dirs = (await listDir(KERNEL, `/mageia/iso/${v}/`)).dirs.filter((d) => /x86_64$/.test(d));
      for (const d of dirs) {
        try {
          const dirPath = `/mageia/iso/${v}/${d}/`;
          const { files } = await listDir(KERNEL, dirPath);
          const iso = files.find((f) => f.endsWith('.iso'));
          if (iso) {
            const ed = d.match(/^Mageia-\d+-(.*)-x86_64$/)?.[1] ?? '';
            ver.files.push(buildFile({
              variant: labelMap[ed] ?? ed, arch: 'x86_64',
              mirrorPath: dirPath + iso, names: files, dirPath,
            }));
          }
        } catch { /* 跳过 */ }
      }
    } catch { /* 跳过 */ }
    return ver;
  }));
}

// KDE neon：files.kde.org，各版本目录下日期子目录（目录名大小写不统一，按小写归一）
async function kdeNeon() {
  const KDE = 'https://files.kde.org';
  const labelMap = {
    user: 'User 版（推荐）', testing: 'Testing', unstable: 'Unstable',
    bigscreen: 'Bigscreen', desktop: 'Desktop', desk: 'Desktop', dev: 'Dev（开发构建）',
  };
  let editions = [...new Map(
    (await listDir(KDE, '/neon/images/')).dirs.map((d) => [d.toLowerCase(), d])
  ).values()];
  // desk 为 desktop 的旧命名目录，二者并存时只取 desktop
  if (editions.some((e) => e.toLowerCase() === 'desktop')) {
    editions = editions.filter((e) => e.toLowerCase() !== 'desk');
  }
  const out = [];
  for (const ed of editions) {
    try {
      const dated = (await listDir(KDE, `/neon/images/${ed}/`)).dirs
        .filter((d) => /^\d{8}-\d{4}$/.test(d))
        .sort();
      const latest = dated.at(-1);
      if (!latest) continue;
      const dirPath = `/neon/images/${ed}/${latest}/`;
      const { files } = await listDir(KDE, dirPath);
      const iso = files.find((f) => f.endsWith('.iso'));
      if (iso) out.push({
        version: `${labelMap[ed.toLowerCase()] ?? ed} (${latest.slice(0, 8)})`,
        lts: false,
        files: [buildFile({
          variant: 'Live 安装镜像', arch: 'amd64',
          mirrorPath: dirPath + iso, names: files, dirPath,
        })],
      });
    } catch { /* 跳过 */ }
  }
  return out;
}

// PureOS：downloads.pureos.net，<版本>/gnome/<日期>/
async function pureos() {
  const PURE = 'https://downloads.pureos.net';
  const top2 = (await listDir(PURE, '/')).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    for (const ed of ['gnome', 'gnome-oem']) {
      try {
        const dated = (await listDir(PURE, `/${v}/${ed}/`)).dirs.sort();
        const latest = dated.at(-1);
        if (!latest) continue;
        const dirPath = `/${v}/${ed}/${latest}/`;
        const { files } = await listDir(PURE, dirPath);
        const iso = files.find((f) => f.endsWith('.iso'));
        if (iso) ver.files.push(buildFile({
          variant: ed === 'gnome' ? 'Live (GNOME)' : 'Live (GNOME, OEM 预装)',
          arch: 'amd64',
          mirrorPath: dirPath + iso, names: files, dirPath,
          mirrors: [{ name: '官方源', url: PURE + dirPath + iso }],
        }));
      } catch { /* 跳过 */ }
    }
    return ver;
  }));
}

// Vanilla OS：GitHub Releases（跳过 rc/beta；兼容新旧资产命名）
async function vanillaOs() {
  const res = await fetch('https://api.github.com/repos/Vanilla-OS/os/releases?per_page=15', {
    headers: { 'User-Agent': 'getdesk-updater/0.1', Accept: 'application/vnd.github+json' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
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
}

// Linux Mint：一个发行版两条产品线——主线（/stable/，基于 Ubuntu）与 LMDE（/debian/，基于 Debian）
async function mint() {
  const deskName = { cinnamon: 'Cinnamon', mate: 'MATE', xfce: 'XFCE' };

  async function mainline() {
    const top2 = (await listDir(USTC, '/linuxmint-cd/stable/')).dirs
      .filter((v) => /^\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .slice(0, 2);
    return Promise.all(top2.map(async (v) => {
      const dirPath = `/linuxmint-cd/stable/${v}/`;
      const { files } = await listDir(USTC, dirPath);
      const ver = { version: v, lts: true, edition: '主线版（基于 Ubuntu）', files: [] };
      for (const f of files) {
        const m = f.match(/linuxmint-[\d.]+-(cinnamon|mate|xfce)-64bit\.iso$/);
        if (m) ver.files.push(buildFile({
          variant: deskName[m[1]], arch: 'amd64', mirrorPath: dirPath + f, names: files, dirPath,
        }));
      }
      return ver;
    }));
  }

  async function lmde() {
    const { files } = await listDir(USTC, '/linuxmint-cd/debian/');
    const isos = files.filter((f) => /^lmde-(\d+)-cinnamon-(32|64)bit\.iso$/.test(f));
    const top2 = isos.map((f) => f.match(/^lmde-(\d+)-/)[1]).sort((a, b) => b - a).slice(0, 2);
    const dirPath = '/linuxmint-cd/debian/';
    return top2.map((n) => {
      const iso = isos.find((f) => f === `lmde-${n}-cinnamon-64bit.iso`);
      return {
        version: `LMDE ${n}`,
        lts: false,
        edition: 'LMDE（基于 Debian）',
        files: iso ? [buildFile({ variant: 'Cinnamon', arch: 'amd64', mirrorPath: dirPath + iso, names: files, dirPath })] : [],
      };
    });
  }

  const [main, lmdeVersions] = await Promise.all([mainline(), lmde()]);
  return [...main, ...lmdeVersions];
}

async function arch() {
  const dirPath = '/archlinux/iso/latest/';
  const { files } = await listDir(USTC, dirPath);
  const iso = files.find((f) => f === 'archlinux-x86_64.iso');
  return [{
    version: 'rolling (latest)',
    lts: false,
    files: iso ? [buildFile({ variant: 'ISO', arch: 'x86_64', mirrorPath: dirPath + iso, names: files, dirPath })] : [],
  }];
}

// deepin：/deepin-cd/releases/<版本>/<架构>/deepin-desktop-community-*.iso
async function deepin() {
  const releases = (await listDir(USTC, '/deepin-cd/releases/')).dirs
    .filter((v) => /^\d+(\.\d+)*$/.test(v));
  const byMajor = new Map();
  for (const v of releases) {
    const major = v.split('.')[0];
    if (!byMajor.has(major) || v.localeCompare(byMajor.get(major), undefined, { numeric: true }) > 0) byMajor.set(major, v);
  }
  const top2 = [...byMajor.values()].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).slice(0, 2);
  const archLabel = { amd64: 'amd64', arm64: 'arm64', loong64: 'loong64', riscv64: 'riscv64', loongarch64: 'loongarch64' };
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    try {
      const arches = (await listDir(USTC, `/deepin-cd/releases/${v}/`)).dirs;
      for (const a of arches) {
        try {
          const dirPath = `/deepin-cd/releases/${v}/${a}/`;
          const { files } = await listDir(USTC, dirPath);
          const iso = files.find((f) => /^deepin-desktop-community-.+\.iso$/.test(f))
            ?? files.find((f) => /^deepin-desktop-.+\.iso$/.test(f));
          if (iso) ver.files.push(buildFile({
            variant: '社区版 Desktop', arch: archLabel[a] ?? a,
            mirrorPath: dirPath + iso, names: files, dirPath,
          }));
        } catch { /* 该架构目录为空/不存在 */ }
      }
    } catch { /* 跳过 */ }
    return ver;
  }));
}

// Kali：/kali-images/kali-<年.季>/ 平铺，含 .torrent 与 SHA256SUMS
async function kali() {
  const releases = (await listDir(USTC, '/kali-images/')).dirs
    .filter((v) => /^kali-\d{4}\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .slice(0, 2);
  const variantMap = {
    'installer': 'Installer 默认版',
    'installer-netinst': '网络安装 (netinst)',
    'installer-purple': 'Kali Purple（安全工具全家桶）',
    'installer-everything': 'Everything（全部工具）',
  };
  return Promise.all(releases.map(async (dir) => {
    const version = dir.replace('kali-', '');
    const dirPath = `/kali-images/${dir}/`;
    const { files } = await listDir(USTC, dirPath);
    const ver = { version, lts: false, files: [] };
    for (const f of files) {
      const m = f.match(/^kali-linux-[\d.]+-(installer-(?:netinst|purple|everything)|installer)-(amd64|arm64)\.iso$/);
      if (m) ver.files.push(buildFile({
        variant: variantMap[m[1]] ?? m[1], arch: m[2],
        mirrorPath: dirPath + f, names: files, dirPath,
      }));
    }
    return ver;
  }));
}

// Pop!_OS：官方镜像站 iso.pop-os.org/<版本>/<架构>/<显卡>/<构建号>/ 存放 ISO（构建号随发布递增），
// 该站禁止目录列表且部分网络不可直连，无法自动发现最新构建号；
// 数据在 distros.json 中按官方发布链接人工维护（ADAPTERS 中不注册，避免每日告警）。
async function pop() {
  const base = 'https://pop.system76.io';
  const { files } = await listDir(base, '/');
  const gpuLabel = { intel: 'Intel 核显版', nvidia: 'NVIDIA 版', amd: 'AMD 版' };
  const isos = files.filter((f) => /^pop-os_\d{2}\.\d{2}_amd64(?:_(intel|nvidia|amd))?_\d+\.iso$/.test(f));
  const top2 = top2ByMajor(isos.map((f) => f.match(/^pop-os_(\d{2}\.\d{2})_/)[1])).slice(0, 2);
  return top2.map((v) => {
    const ver = { version: v, lts: /\.04$/.test(v), files: [] };
    for (const f of isos) {
      const m = f.match(/^pop-os_(\d{2}\.\d{2})_amd64(?:_(intel|nvidia|amd))?_(\d+)\.iso$/);
      if (m && m[1] === v) ver.files.push(buildFile({
        variant: gpuLabel[m[2]] ?? '通用版',
        arch: 'amd64',
        mirrorPath: `/${f}`,
        names: files,
        dirPath: '/',
        mirrors: [{ name: '官方', url: `${base}/${f}` }],
      }));
    }
    return ver;
  });
}

// CentOS Stream：/centos-stream/<N>-stream/BaseOS/<架构>/iso/，latest 链接指向当前快照
async function centosStream() {
  const top2 = (await listDir(USTC, '/centos-stream/')).dirs
    .filter((v) => /^\d+-stream$/.test(v))
    .map((v) => v.replace('-stream', ''))
    .sort((a, b) => b - a)
    .slice(0, 2);
  const variantMap = { dvd1: 'DVD', boot: 'Boot (网络安装)' };
  return Promise.all(top2.map(async (n) => {
    const ver = { version: `${n} Stream`, lts: false, files: [] };
    for (const arch of ['x86_64', 'aarch64']) {
      try {
        const dirPath = `/centos-stream/${n}-stream/BaseOS/${arch}/iso/`;
        const { files } = await listDir(USTC, dirPath);
        for (const f of files) {
          const m = f.match(new RegExp(`^CentOS-Stream-\\d+-latest-${arch}-(dvd1|boot)\\.iso$`));
          if (m) ver.files.push(buildFile({
            variant: variantMap[m[1]], arch, mirrorPath: dirPath + f, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
    }
    return ver;
  }));
}

// Gentoo：滚动构建，/gentoo/releases/amd64/autobuilds/current-install-amd64-minimal/
async function gentoo() {
  const dirPath = '/gentoo/releases/amd64/autobuilds/current-install-amd64-minimal/';
  const { files } = await listDir(USTC, dirPath);
  const iso = files.filter((f) => /^install-amd64-minimal-[\dTZ]+\.iso$/.test(f)).sort().pop();
  return [{
    version: 'rolling (latest)',
    lts: false,
    files: iso ? [buildFile({ variant: '最小安装 (minimal)', arch: 'amd64', mirrorPath: dirPath + iso, names: files, dirPath })] : [],
  }];
}



// ---------- 官方下载页适配器（无公开目录列表或镜像源单一，直接解析官方页面/站点） ----------

// elementary OS：官网首页内嵌当前版本的下载对话框，提供各架构的
// 官方 CDN 签名直链与 magnet 种子。签名链接会随页面更新轮换，需每次更新时重新抓取。
async function elementaryOs() {
  const html = await fetchText('https://elementary.io/');
  // <a class="button download-link http x86" href="//sgp1.dl.elementary.io/download/<token>/elementaryos-8.1-stable-amd64.20260219.iso">
  const byArch = new Map(); // arch -> { iso, magnet }
  for (const m of html.matchAll(/class="button download-link (http|magnet) (arm|x86)"[^>]*href="([^"]+)"/g)) {
    const kind = m[1];
    const arch = m[2] === 'x86' ? 'amd64' : 'arm64';
    const href = m[3].startsWith('//') ? 'https:' + m[3] : m[3];
    const entry = byArch.get(arch) ?? (byArch.set(arch, { iso: null, magnet: null }), byArch.get(arch));
    if (kind === 'http') entry.iso = href; else entry.magnet = href;
  }
  const isoName = html.match(/elementaryos-([\d.]+)-stable-(amd64|arm64)\.(\d{8})\.iso/);
  if (!byArch.size || !isoName) return [];
  const files = [];
  for (const [arch, { iso, magnet }] of byArch) {
    if (!iso) continue;
    files.push({
      variant: arch === 'amd64' ? '安装镜像（Intel/AMD 64-bit）' : '安装镜像（ARM 64-bit）',
      arch,
      mirrors: [{ name: '官方源', url: iso }],
      torrent: magnet,
      checksumUrl: null,
    });
  }
  return [{ version: isoName[1], lts: false, files }];
}

// Zorin OS：官网下载页每个大版本列出官方镜像（含南大/交大等）。
// 从 /os/download/ 定位最新 Core 版目录，再抓取镜像列表页中的 ISO 直链。
async function zorinOs() {
  const home = await fetchText('https://zorin.com/os/download/');
  const majorM = home.match(/href="\/os\/download\/(\d+)\/core\/"/);
  const coreSec = home.match(/id="core"[\s\S]{0,2500}/)?.[0] ?? '';
  const verM = coreSec.match(/Zorin OS (\d+\.\d+(?:\.\d+)?)/) ?? home.match(/Zorin OS (\d+\.\d+(?:\.\d+)?)/);
  if (!majorM || !verM) return [];
  const html = await fetchText('https://zorin.com/os/download/' + majorM[1] + '/core/');
  const urls = [...new Set([...html.matchAll(/href="(https?:\/\/[^"]+Zorin-OS-[\d.]+-Core-64-bit\.iso)"/g)].map((x) => x[1]))];
  if (!urls.length) return [];
  // 优先国内/国际知名镜像；其余按官方页面顺序补足（至多 6 个）
  const FAVORITES = [
    ['mirrors.nju.edu.cn', '南京大学镜像'],
    ['mirror.sjtu.edu.cn', '上海交大镜像'],
    ['mirrors.edge.kernel.org', 'kernel.org（国际）'],
    ['mirror.kakao.com', 'Kakao（国际）'],
    ['mirror.kumi.systems', 'Kumi（国际）'],
  ];
  const picked = [];
  const hostOf = (u) => { try { return new URL(u).hostname; } catch { return u; } };
  for (const [host, name] of FAVORITES) {
    const u = urls.find((x) => hostOf(x) === host);
    if (u) picked.push({ name, url: u });
  }
  for (const u of urls) {
    if (picked.length >= 6) break;
    if (!picked.some((p) => p.url === u)) picked.push({ name: '官方镜像站', url: u });
  }
  return [{
    version: verM[1],
    lts: false,
    edition: 'Core（标准版）',
    files: [{
      variant: 'Core（标准版）',
      arch: 'amd64',
      mirrors: picked,
      torrent: null,
      checksumUrl: null,
    }],
  }];
}

// Manjaro：官网 x86 下载页直接列出各桌面版 ISO（download.manjaro.org，滚动版按桌面分组）
async function manjaro() {
  const html = await fetchText('https://manjaro.org/products/download/x86');
  const editionLabel = { kde: 'KDE Plasma', xfce: 'Xfce', gnome: 'GNOME', cinnamon: 'Cinnamon', i3: 'i3' };
  const byVersion = new Map(); // 版本 -> [{ label, url }]
  for (const m of html.matchAll(/href="(https:\/\/download\.manjaro\.org\/([a-z0-9]+)\/([\d.]+)\/[^"]+\.iso)"/g)) {
    const url = m[1], ed = m[2], ver = m[3];
    const label = editionLabel[ed] ?? ed;
    if (!byVersion.has(ver)) byVersion.set(ver, []);
    byVersion.get(ver).push({ label, url });
  }
  return [...byVersion.entries()]
    .sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }))
    .map(([ver, list]) => ({
      version: ver,
      lts: false,
      files: list.map(({ label, url }) => ({
        variant: label + ' 桌面版',
        arch: 'x86_64',
        mirrors: [{ name: '官方源', url }],
        torrent: null,
        checksumUrl: null,
      })),
    }))
    .filter((v) => v.files.length);
}

// Solus：官方 downloads.getsol.us，/isos/<日期>/ 平铺各桌面版 ISO（滚动版，取最新日期目录）
async function solus() {
  const base = 'https://downloads.getsol.us';
  const dated = (await listDir(base, '/isos/')).dirs.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const latest = dated.at(-1);
  if (!latest) return [];
  const dirPath = '/isos/' + latest + '/';
  const { files } = await listDir(base, dirPath);
  const out = [];
  for (const f of files) {
    const m = f.match(/^Solus-(Budgie|GNOME|Plasma|Xfce)-Release-\d{4}-\d{2}-\d{2}\.iso$/);
    if (!m) continue;
    out.push({
      variant: m[1] + ' 桌面',
      arch: 'amd64',
      mirrors: [{ name: '官方源', url: base + dirPath + f }],
      torrent: base + '/torrents/' + f + '.torrent',
      checksumUrl: base + dirPath + f + '.sha256sum',
    });
  }
  return out.length ? [{ version: 'rolling（' + latest + '）', lts: false, files: out }] : [];
}

// Garuda Linux：官方构建站 iso.builds.garudalinux.org，
// /iso/garuda/<桌面>/<YYMMDD>/ 内平铺 ISO + .sha256 + .torrent（滚动版，各桌面取最新构建）
async function garuda() {
  const base = 'https://iso.builds.garudalinux.org';
  const editionLabel = {
    'dr460nized': 'Dr460nized（KDE 旗舰版）', 'dr460nized-gaming': 'Dr460nized Gaming',
    gnome: 'GNOME', cinnamon: 'Cinnamon', xfce: 'XFCE', hyprland: 'Hyprland',
    sway: 'Sway', i3: 'i3', mokka: 'Mokka', 'kde-lite': 'KDE Lite',
  };
  const present = new Set((await listDir(base, '/iso/garuda/')).dirs);
  const files = [];
  let newestDate = '';
  for (const ed of Object.keys(editionLabel)) {
    if (!present.has(ed)) continue;
    try {
      const dated = (await listDir(base, '/iso/garuda/' + ed + '/')).dirs
        .filter((d) => /^\d{6}$/.test(d)).sort();
      const date = dated.at(-1);
      if (!date) continue;
      const dirPath = '/iso/garuda/' + ed + '/' + date + '/';
      const { files: dirFiles } = await listDir(base, dirPath);
      const iso = dirFiles.find((f) => f.endsWith('.iso'));
      if (!iso) continue;
      if (date > newestDate) newestDate = date;
      files.push({
        variant: editionLabel[ed],
        arch: 'x86_64',
        mirrors: [{ name: '官方源', url: base + dirPath + iso }],
        torrent: base + dirPath + iso + '.torrent',
        checksumUrl: base + dirPath + iso + '.sha256',
      });
    } catch { /* 该桌面无可用构建则跳过 */ }
  }
  return files.length ? [{ version: 'rolling（' + newestDate + '）', lts: false, files }] : [];
}



// MX Linux：官方镜像监视页 rsync-mxlinux.org/mirmon 公布的 ISO 镜像布局，
// 路径统一为 <root>/MX/Final/<Xfce|KDE|Fluxbox>/MX-<版本>_<桌面>[_ahs]_x64.iso。
// 以交大 SJTUG 镜像为准抓目录，同相对路径在多个国内镜像生成下载链接。
async function mxLinux() {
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
        mirrors: BASES.map(({ name, base }) => ({ name, url: base + relPath })),
        torrent: null,
        checksumUrl: BASES[0].base + dirPath + iso + '.sha256',
      })),
    }));
}


// openKylin（开放麒麟）：官网下载中心的镜像项通过 download-smp.php?id= 302 指向真实 ISO
// （3.0 走 cdimage.openkylin.top，旧版/部分架构走就近镜像）。id 随官网发布中心变动，
// 新大版本/新下载项出现时需在下方补充 id（可从 os-cn.html 的 DOWNLOAD_PAGE_DATA 或 md5 页核对）。
async function openKylin() {
  const MD5_URL = 'https://www.openkylin.top/md5.html';
  const ITEMS = [
    ['3.0', 'x86_64', 131], ['3.0', 'arm64', 132], ['3.0', 'loong64', 133],
    ['2.0 SP2', 'x86_64', 116], ['2.0 SP2', 'arm64', 118], ['2.0 SP2', 'loong64', 117],
  ];
  async function redirectTo(id) {
    const url = 'https://www.openkylin.top/downloads/download-smp.php?id=' + id;
    try {
      const { stdout } = await execFileAsync(
        'curl', ['-s', '-I', '-L', '--max-time', '15', '-o', '/dev/null', '-w', '%{url_effective}', url],
        { timeout: 20000 }
      );
      return /^https?:\/\//i.test(stdout) ? stdout : null;
    } catch { return null; }
  }
  const byVersion = new Map();
  for (const [ver, arch, id] of ITEMS) {
    const iso = await redirectTo(id);
    if (!iso) { console.warn('  openKylin id ' + id + ' 解析失败'); continue; }
    if (!byVersion.has(ver)) byVersion.set(ver, []);
    byVersion.get(ver).push({
      variant: 'Desktop',
      arch,
      mirrors: [{ name: '官方下载（自动就近）', url: iso }],
      torrent: null,
      checksumUrl: MD5_URL,
    });
  }
  return [...byVersion.entries()]
    .sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }))
    .map(([ver, files]) => ({ version: ver, lts: false, files }))
    .filter((v) => v.files.length);
}


// NixOS：官方下载页指向 channels.nixos.org/<稳定通道>/latest-nixos-<类型>-<架构>-linux.iso，
// 自动取当前稳定通道并推算上一通道（NixOS 每年 .05/.11 两个稳定版）。
async function nixos() {
  const html = await fetchText('https://nixos.org/download/');
  const m = html.match(/channels\.nixos\.org\/(nixos-(\d{2}\.0[15]))\/latest-nixos-graphical-x86_64-linux\.iso/);
  if (!m) return [];
  const ver = m[2];
  const [yy, mm] = ver.split('.').map(Number);
  const prevVer = mm === 5 ? String(yy - 1).padStart(2, '0') + '.11' : String(yy).padStart(2, '0') + '.05';
  const channels = [...new Set([ver, prevVer])];
  return channels.map((ch) => {
    const files = [];
    for (const [prof, label, arch] of [
      ['graphical', 'GNOME 图形化安装', 'x86_64'],
      ['graphical', 'GNOME 图形化安装', 'aarch64'],
      ['minimal', 'Minimal 最小安装', 'x86_64'],
    ]) {
      const base = 'https://channels.nixos.org/nixos-' + ch + '/latest-nixos-' + prof + '-' + arch + '-linux.iso';
      files.push({ variant: label, arch, mirrors: [{ name: '官方源', url: base }], torrent: null, checksumUrl: base + '.sha256' });
    }
    return { version: ch, lts: false, files };
  });
}

// SteamOS：Valve 官方仅提供 Steam Deck 恢复镜像（steamdeck-images.steamos.cloud/recovery/）
async function steamos() {
  const HOST = 'https://steamdeck-images.steamos.cloud';
  const { files } = await listDir(HOST, '/recovery/');
  const recs = files.map((f) => f.match(/^steamdeck-recovery-(\d+)\.img\.(bz2|zip)$/)).filter(Boolean);
  const n = recs.reduce((a, r) => Math.max(a, Number(r[1])), 0);
  if (!n) return [];
  return [{
    version: 'SteamOS 3（Steam Deck 恢复镜像）',
    lts: false,
    files: ['zip', 'bz2'].map((ext) => ({
      variant: '出厂恢复镜像 (.img.' + ext + ')',
      arch: 'x86_64',
      mirrors: [{ name: '官方源', url: HOST + '/recovery/steamdeck-recovery-' + n + '.img.' + ext }],
      torrent: null,
      checksumUrl: null,
    })),
  }];
}

// CachyOS：官网下载页 JSON 内给出各版本直链（desktop/handheld），镜像含南大/中科大
async function cachyos() {
  const html = await fetchText('https://cachyos.org/download');
  const CN = [
    ['mirrors.ustc.edu.cn', '中科大镜像'],
    ['mirror.nju.edu.cn', '南京大学镜像'],
  ];
  const editionMap = { desktop: 'Desktop（桌面版）', handheld: 'Handheld（掌机版）' };
  const out = [];
  for (const m of html.matchAll(/https:\/\/cdn77\.cachyos\.org\/ISO\/(desktop|handheld)\/(\d{6})\/([^"&<]+?\.iso)/g)) {
    const [edition, build, name] = [m[1], m[2], m[3]];
    const rel = '/ISO/' + edition + '/' + build + '/' + name;
    const mirrors = [];
    // 国内镜像可能不同步掌机版，逐个 HEAD 校验后收录
    for (const [host, label] of CN) {
      const u = 'https://' + host + '/cachyos' + rel;
      if (await headOk(u)) mirrors.push({ name: label, url: u });
    }
    mirrors.push({ name: '官方源', url: 'https://cdn77.cachyos.org' + rel });
    out.push({
      variant: editionMap[edition] ?? edition,
      arch: 'x86_64',
      mirrors,
      torrent: null,
      checksumUrl: 'https://cdn77.cachyos.org' + rel + '.sha256',
    });
  }
  return out.length ? [{ version: 'rolling（' + (out[0].mirrors[0].url.match(/\/(\d{6})\//)?.[1] ?? '') + '）', lts: false, files: out }] : [];
}

// Omarchy（DHH 出品）：官网首页提供 iso.omarchy.org 直链与 SHA256
async function omarchy() {
  const html = await fetchText('https://omarchy.org/');
  const m = html.match(/https?:\/\/iso\.omarchy\.org\/(omarchy-([\d.]+)\.iso)/);
  if (!m) return [];
  return [{
    version: m[2],
    lts: false,
    files: [{
      variant: '默认桌面安装镜像',
      arch: 'x86_64',
      mirrors: [{ name: '官方源', url: m[1] }],
      torrent: null,
      checksumUrl: m[1] + '.sha256',
    }],
  }];
}

// EndeavourOS：官网下载页列出当次发布镜像及各国镜像（含国内吉大/交大/清华）
async function endevaour() {
  const html = await fetchText('https://endeavouros.com/download/');
  const isoM = html.match(/href="(https?:\/\/[^"]+?\/iso\/(EndeavourOS_[^"]+?\.iso))"/);
  if (!isoM) return [];
  const url = isoM[1];
  const name = isoM[2];
  const fm = name.match(/^EndeavourOS_(.+)-(.+?\.iso)$/); // 兜底名
  const cn = [...new Set([...html.matchAll(/href="(https?:\/\/(?:mirrors\.jlu\.edu\.cn|mirror\.sjtu\.edu\.cn|mirrors\.tuna\.tsinghua\.edu\.cn)\/endeavouros\/iso\/[^"]+\.iso)"/g)].map((x) => x[1]))];
  const mirrors = [];
  const labelByHost = { 'mirrors.jlu.edu.cn': '吉林大学镜像', 'mirror.sjtu.edu.cn': '上海交大镜像', 'mirrors.tuna.tsinghua.edu.cn': '清华镜像' };
  for (const u of cn.slice(0, 3)) mirrors.push({ name: labelByHost[new URL(u).hostname] ?? '国内镜像', url: u });
  mirrors.push({ name: '官方发布页', url: 'https://endeavouros.com/download/' });
  const dm = name.match(/-(\d{4}\.\d{2}\.\d{2})\.iso$/);
  return [{
    version: dm ? 'rolling（' + dm[1] + '）' : 'rolling',
    lts: false,
    files: [{ variant: '默认安装镜像（在线安装）', arch: 'x86_64', mirrors, torrent: null, checksumUrl: cn[0] ? cn[0].replace(/\.iso$/, '.iso.sha512sum') : null }],
  }];
}



// TUXEDO OS：官方 ISO 列表页 os.tuxedocomputers.com，文件名带时间戳
async function tuxedoOs() {
  const html = await fetchText('https://os.tuxedocomputers.com/');
  const names = [...html.matchAll(/TUXEDO-OS-(\d{12})\.iso/g)].map((x) => x[1]).sort();
  const stamp = names.at(-1);
  if (!stamp) return [];
  const base = 'https://os.tuxedocomputers.com/TUXEDO-OS-' + stamp + '.iso';
  const date = stamp.slice(0, 4) + '.' + stamp.slice(4, 6) + '.' + stamp.slice(6, 8);
  return [{
    version: 'rolling（' + date + '）',
    lts: false,
    files: [{
      variant: 'KDE Plasma 桌面版',
      arch: 'x86_64',
      mirrors: [{ name: '官方源', url: base }],
      torrent: base + '.torrent',
      checksumUrl: null,
    }],
  }];
}

// Linuxfx（现品牌 Winux）：官网给出 SourceForge 官方镜像文件名
async function linuxfx() {
  const html = await fetchText('https://www.winux.is/');
  const m = html.match(/projectname=windows-linux&filename=([\w.-]+\.iso)/);
  if (!m) return [];
  const file = m[1];
  const fm = file.match(/^winux-(\d+)\.(\d{2})\.(\d{2})/);
  return [{
    version: fm ? fm[1] + '（' + fm[2] + '.' + fm[3] + '）' : 'latest',
    lts: false,
    files: [{
      variant: 'Windows 风格桌面版',
      arch: 'x86_64',
      mirrors: [
        { name: '官方源（SourceForge）', url: 'https://downloads.sourceforge.net/project/windows-linux/' + file },
        { name: '官方下载页', url: 'https://www.winux.is/download' },
      ],
      torrent: null,
      checksumUrl: null,
    }],
  }];
}

const ADAPTERS = {
  ubuntu,
  debian,
  fedora,
  'rocky-linux': () => rhelCompatible('rocky', { dvd: 'DVD', minimal: 'Minimal', boot: 'Boot (网络安装)' }, USTC),
  // 中科大/清华均无 almalinux，抓取源直接用官方 repo；下载链接同样只有官方
  'almalinux': () => rhelCompatible('almalinux', { dvd: 'DVD', minimal: 'Minimal', boot: 'Boot (网络安装)' }, 'https://repo.almalinux.org'),
  'opensuse': openSuse,
  'linux-mint': mint,
  'arch-linux': arch,
  'centos-stream': centosStream,
  gentoo,
  mageia,
  'kde-neon': kdeNeon,
  pureos,
  'vanilla-os': vanillaOs,
  deepin,
  'kali-linux': kali,
  // 'pop-os': 见上方注释，版本链接人工维护于数据文件
  // elementary OS / Zorin OS / Manjaro / Solus / Garuda：见上方“官方下载页适配器”
  'elementary-os': elementaryOs,
  'zorin-os': zorinOs,
  manjaro,
  solus,
  garuda,
  // MX Linux：官方 ISO 仅镜像站分发（无自营下载服务器），镜像布局见上方 mxLinux()
  'mx-linux': mxLinux,
  // openKylin：见上方 openKylin()（下载 id 随官网发布中心维护）
  openkylin: openKylin,
  // NixOS / SteamOS / CachyOS / Omarchy / EndeavourOS
  nixos,
  steamos,
  cachyos,
  omarchy,
  endevaour,
  'endeavouros': endevaour,
  'tuxedo-os': tuxedoOs,
  linuxfx,
  // Clear Linux OS：官网 clearlinux.org 与 CDN download.clearlinux.org 国内不可达，
  // 无可用抓取源，保留 JSON 内官方下载页入口，暂不自动更新
};

export const adapters = ADAPTERS;

export async function runUpdate() {
  const distros = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
  for (const d of distros) {
    const adapter = ADAPTERS[d.slug];
    if (!adapter) continue;
    try {
      const versions = await adapter();
      if (versions?.length && versions.some((v) => v.files.length)) {
        d.versions = versions.map(({ released, eol, codename, ...v }) => v);
        console.log(`✓ ${d.slug}: ${versions.map((v) => `${v.version}(${v.files.length} 文件)`).join(', ')}`);
      } else {
        console.warn(`⚠ ${d.slug}: 未发现文件，保留原数据`);
      }
    } catch (e) {
      console.warn(`⚠ ${d.slug}: 抓取失败(${e.message})，保留原数据`);
    }
  }
  // 官方源链接：按 mirrorPath 推导官方 URL，逐一经 HEAD 校验后追加（并发 4）
  const tasks = [];
  for (const d of distros) {
    for (const v of d.versions) {
      for (const f of v.files) {
        if (!f.mirrorPath) continue;
        const url = officialUrlFor(f.mirrorPath);
        if (!url || f.mirrors.some((m) => m.url === url)) continue;
        tasks.push({ f, url });
      }
    }
  }
  let officialOk = 0;
  const appended = new Set(); // 避免重复附加同一 URL
  for (let i = 0; i < tasks.length; i += 4) {
    await Promise.all(tasks.slice(i, i + 4).map(async ({ f, url }) => {
      if (await headOk(url)) {
        f.mirrors.push({ name: '官方源', url });
        officialOk++;
        appended.add(url);
      }
    }));
  }

  // 官方源 HEAD 常有瞬时失败（限流/超时），对未成功的全部重试两次
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = tasks.filter(({ url }) => !appended.has(url));
    if (!failed.length) break;
    for (const { f, url } of failed) {
      if (await headOk(url)) {
        f.mirrors.push({ name: '官方源', url });
        officialOk++;
        appended.add(url);
        console.log(`  重试成功: ${url}`);
      }
    }
  }
  console.log(`官方源链接: ${officialOk}/${tasks.length} 个可达已追加`);
  // mirrorPath 是构造链接用的内部字段，落盘前删除
  for (const d of distros) for (const v of d.versions) for (const f of v.files) delete f.mirrorPath;

  writeFileSync(DATA_FILE, JSON.stringify(distros, null, 2) + '\n');
  console.log('distros.json 已更新');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runUpdate();
}
