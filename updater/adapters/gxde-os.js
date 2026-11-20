// GXDE OS（基于 Debian 的国产发行版，采用源自 deepin 15 的 GXDE 桌面环境）：
// 官方 ISO 站 repo.gxde.top 直连不稳定，故以官方推荐的“教育网联合镜像站”作为版本目录抓取源
// （mirrors.cernet.edu.cn 实际回源山东大学）；镜像站已下架的旧版本回落到 SourceForge 官方发布页。
import { fetchText, headOk, sleep } from '../lib.js';

const CHANNELS = [
  { name: '教育网联合镜像', base: 'https://mirrors.cernet.edu.cn/GXDE/ISO/' },
  { name: '山东大学镜像', base: 'https://mirrors.sdu.edu.cn/GXDE/ISO/' },
];
const OFFICIAL = { name: '官方源', base: 'https://repo.gxde.top/ISO/' };
const SF_BASE = 'https://sourceforge.net/projects/gxde-os/files/';

// 架构目录 → 展示用 arch 字段
const ARCH = {
  amd64: 'x86_64',
  i386: 'x86',
  arm64: 'arm64',
  loong64: 'loong64',
  riscv64: 'riscv64',
  mips64el: 'mips64el',
};
// 预发布/其它产品线目录不收录
const SKIP = /(beta|alpha|rc\d*|deepin|maintenance|daily)/i;
// 明确废弃/误发布/需下架的版本：避免更新时被重新抓回（如 25.4.1 为旧版本）
const SKIP_VERSIONS = new Set(['25.4.1']);

// 镜像站是 Apache 目录索引（href="./xxx.iso"），SourceForge 的 href 里 ISO 名在中间
// （/files/<版本>/<ISO>/download），故都从 href 中正则提取文件名而不是取末段
const isoNameFromHref = (href) => href.match(/([A-Za-z0-9_.+-]+\.iso)(?:["/?]|$)/i)?.[1] ?? null;

function isoNames(html, version) {
  const out = new Set();
  for (const m of html.matchAll(/href="([^"]+\.iso[^"]*)"/gi)) {
    const name = decodeURIComponent(isoNameFromHref(m[1]) ?? '');
    // SourceForge 侧栏会混入其它版本的“最近文件”，按版本号过滤
    if (!name || (version && !name.includes(version))) continue;
    out.add(name);
  }
  return [...out];
}

// SourceForge：新版本文件直接挂在版本目录下，旧版本按架构分子目录
async function sfIsos(version) {
  const found = new Set();
  const collect = (html) => isoNames(html, version).forEach((n) => found.add(n));
  try { collect(await fetchText(`${SF_BASE}${version}/`)); } catch { /* ignore */ }
  if (!found.size) {
    for (const arch of Object.keys(ARCH)) {
      try { collect(await fetchText(`${SF_BASE}${version}/${arch}/`)); } catch { /* ignore */ }
    }
  }
  return [...found];
}

const archOfIso = (name) => name.match(/_(amd64|i386|arm64|loong64|riscv64|mips64el)\.iso$/i)?.[1].toLowerCase() ?? null;

// 同一版本可能有 fix1 之类的重建版：写进 variant，版本号保持目录名
const variantOf = (name) => {
  const fix = name.match(/-(fix\d+)_/i)?.[1];
  return fix ? `桌面版（${fix}）` : '桌面版';
};

async function headOk2(url) {
  if (await headOk(url)) return true;
  await sleep(400);
  return headOk(url);
}

export default async function () {
  const rootHtml = await fetchText(CHANNELS[0].base);
  const versions = [...new Set([...rootHtml.matchAll(/href="\.\/([^"/]+)\/"/g)].map((m) => m[1]))]
    .filter((v) => /^\d+(\.\d+)*$/.test(v) && !SKIP.test(v) && !SKIP_VERSIONS.has(v))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .slice(0, 2);

  const out = [];
  for (const version of versions) {
    const files = [];
    // 1) 镜像站：逐架构目录找 ISO（含各镜像可达性校验）
    for (const arch of Object.keys(ARCH)) {
      let names = [];
      for (const c of CHANNELS) {
        try {
          names = isoNames(await fetchText(`${c.base}${version}/${arch}/`));
        } catch { names = []; }
        if (names.length) break;
      }
      const iso = names.find((n) => archOfIso(n) === arch);
      if (!iso) continue;
      const mirrors = [];
      for (const c of CHANNELS) {
        const url = `${c.base}${version}/${arch}/${iso}`;
        if (await headOk2(url)) mirrors.push({ name: c.name, url });
      }
      const officialUrl = `${OFFICIAL.base}${version}/${arch}/${iso}`;
      if (await headOk2(officialUrl)) mirrors.push({ name: OFFICIAL.name, url: officialUrl });
      const checksumUrl = `${CHANNELS[0].base}${version}/${arch}/sha256sum`;
      files.push({
        variant: variantOf(iso),
        arch: ARCH[arch],
        mirrors,
        torrent: null,
        checksumUrl: (await headOk(checksumUrl)) ? checksumUrl : null,
      });
    }
    // 2) SourceForge：官方发布页留存了镜像站已下架的旧版本，也作为当前版本的备用源
    try {
      for (const iso of await sfIsos(version)) {
        const arch = archOfIso(iso);
        if (!arch) continue;
        const url = `${SF_BASE}${version}/${iso}/download`;
        // SourceForge 的 /download 直链并非都真实存在（版本目录与文件层级可能不一致），逐一校验
        if (!(await headOk2(url))) continue;
        const hit = files.find((f) => f.arch === ARCH[arch] && f.variant === variantOf(iso));
        if (hit) {
          if (!hit.mirrors.some((m) => m.url === url)) hit.mirrors.push({ name: 'SourceForge（官方发布页）', url });
        } else {
          files.push({
            variant: variantOf(iso),
            arch: ARCH[arch],
            mirrors: [{ name: 'SourceForge（官方发布页）', url }],
            torrent: null,
            checksumUrl: null,
          });
        }
      }
    } catch { /* SourceForge 不可达时忽略 */ }
    // 同一架构同时存在原始版与 fix 重建版时，只保留 fix 版（更晚发布）
    const fixedArches = new Set(files.filter((f) => /fix/.test(f.variant)).map((f) => f.arch));
    const kept = files.filter((f) => !fixedArches.has(f.arch) || /fix/.test(f.variant));
    if (kept.length) out.push({ version, lts: false, files: kept });
  }
  return out;
}
