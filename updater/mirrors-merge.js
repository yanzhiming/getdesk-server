// 镜像目录合入：从 Sync-Mirror-ISO 引擎产出的 catalog.json 拉取「文件名 → 各源真实验证链接」，
// 替换适配器盲推的 mirrors 字段（发现于目录列表 = 验证通过，杜绝路径同构盲推的死链）。
// 三级降级：今日 catalog（CNB raw API）→ 本地缓存上次版本 → 不合入（走官方源 HEAD 校验兜底），
// 任何情况下不阻塞版本数据更新。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { USTC, officialUrlFor } from './lib.js';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 上次 catalog 的本地缓存：拉取失败时的降级数据源（随 data 一起提交回仓库，跨流水线生效）
const CACHE_FILE = path.join(__dirname, '../data/.catalog-cache.json');
// 本地开发/调试兜底：同工作区存在 Sync-Mirror-ISO 产出的 catalog.json 时可直接使用
const SIBLING_CATALOG = path.join(__dirname, '../../Sync-Mirror-ISO/catalog.json');
const CATALOG_URL = 'https://api.cnb.cool/yanzhiming/getdesk/Sync-Mirror-ISO/-/git/raw/main/catalog.json';

// server slug → 引擎 distro id（opensuse 一对二展开；仅列出引擎已配置 ISO 规则的发行版）
const CATALOG_SLUG_MAP = {
  ubuntu: ['ubuntu'],
  debian: ['debian'],
  fedora: ['fedora'],
  'linux-mint': ['linuxmint'],
  'mx-linux': ['mxlinux'],
  deepin: ['deepin'],
  'kali-linux': ['kali'],
  opensuse: ['opensuse-leap', 'opensuse-tumbleweed'],
  endeavouros: ['endeavouros'],
  nixos: ['nixos'],
  'void-linux': ['void-linux'],
  cachyos: ['cachyos'],
  haiku: ['haiku'],
};

function loadLocalCatalog(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function loadCache(reason) {
  const localPath = process.env.CATALOG_FILE || SIBLING_CATALOG;
  const local = loadLocalCatalog(localPath);
  if (local?.distros) {
    try {
      writeFileSync(CACHE_FILE, JSON.stringify(local));
    } catch {
      /* 缓存写失败不影响本次合入 */
    }
    return local;
  }
  const cached = loadLocalCatalog(CACHE_FILE);
  if (cached) return cached;
  console.warn(`⚠ catalog 不可用（${reason}），本次不合入镜像链接`);
  return null;
}

async function fetchCatalog() {
  // 本地环境无 CNB_TOKEN，直接走缓存降级
  if (!process.env.CNB_TOKEN) return loadCache('未配置 CNB_TOKEN');
  try {
    const { stdout } = await execFileAsync(
      'curl',
      ['-fsSL', '--max-time', '60', '-H', `Authorization: Bearer ${process.env.CNB_TOKEN}`, CATALOG_URL],
      { timeout: 70000, maxBuffer: 64 * 1024 * 1024 }
    );
    const catalog = JSON.parse(stdout);
    try {
      writeFileSync(CACHE_FILE, stdout);
    } catch {
      /* 缓存写失败不影响本次合入 */
    }
    return catalog;
  } catch (e) {
    console.warn(`⚠ 拉取今日 catalog 失败(${e.message})，尝试本地缓存`);
    return loadCache(`拉取失败且无缓存(${e.message})`);
  }
}

// 辅助链接（torrent/校验值）重定向：catalog 命中的文件指向首个国内镜像的同目录
// （跟随该源真实路径布局）；未命中的指向官方源同路径；官方推导不出则保留 USTC（发现源刚列过目录）
function rebaseAuxUrl(auxUrl, link) {
  if (!auxUrl) return auxUrl;
  const basename = auxUrl.split('/').pop();
  if (link) return link.replace(/[^/]*$/, '') + basename;
  const rel = auxUrl.startsWith(USTC) ? auxUrl.slice(USTC.length) : null;
  return (rel && officialUrlFor(rel)) || auxUrl;
}

/**
 * 把 catalog 中「文件名全等」命中的链接合入各文件的 f.mirrors（附 verifiedAt 时间戳），
 * 并把 torrent/checksumUrl 从硬编码的 USTC 域名改指到真实可用的源。
 * @returns {{merged:number, total:number, source:string}} 合入统计
 */
export async function mergeMirrors(distros) {
  const catalog = await fetchCatalog();
  const stats = { merged: 0, total: 0, source: 'none' };
  if (!catalog?.distros) return stats;
  stats.source = catalog.generatedAt ?? 'unknown';

  const verifiedAt = catalog.generatedAt ?? new Date().toISOString();
  for (const d of distros) {
    const engineIds = CATALOG_SLUG_MAP[d.slug];
    if (!engineIds) continue;
    const fileMaps = engineIds.map((id) => catalog.distros[id]?.files).filter(Boolean);
    if (!fileMaps.length) continue;

    for (const v of d.versions ?? []) {
      for (const f of v.files ?? []) {
        // 辅助链接不再硬编码 USTC 域名
        f.torrent = rebaseAuxUrl(f.torrent, null);
        f.checksumUrl = rebaseAuxUrl(f.checksumUrl, null);

        if (!f.mirrorPath) continue;
        stats.total++;
        const hit = fileMaps.map((m) => m[f.mirrorPath.split('/').pop()]).find(Boolean);
        if (!hit) continue; // catalog 未命中：走官方源 HEAD 校验兜底
        stats.merged++;
        // 同名文件跨版本目录时（如 NixOS 的 latest-*.iso 在每个稳定通道目录里同名），
        // 用 mirrorPath 包含的版本目录名（link.dir）过滤出本版本目录的链接，避免版本错位
        let links = hit.links;
        const dirs = new Set(links.map((l) => l.dir).filter(Boolean));
        if (dirs.size > 1) {
          const matched = links.filter((l) => l.dir && f.mirrorPath.includes(l.dir));
          if (matched.length) links = matched;
        }
        // catalog 链接替换同名镜像（含适配器留的目录页链接），国际镜像、官方发布页等
        // 不同名的链接保留，保证用户始终有路可走
        const incoming = links.map((l) => ({ name: l.name, url: l.url, verifiedAt }));
        const kept = (f.mirrors ?? []).filter((m) => !incoming.some((l) => l.name === m.name));
        f.mirrors = [...incoming, ...kept];
        // torrent/校验值跟随首个国内镜像的同目录（路径布局与该源真实一致）
        const cnLink = (links.find((l) => l.region === 'cn') ?? links[0])?.url;
        f.torrent = rebaseAuxUrl(f.torrent, cnLink);
        f.checksumUrl = rebaseAuxUrl(f.checksumUrl, cnLink);
      }
    }
  }
  console.log(`镜像目录合入：catalog 生成于 ${stats.source}，命中 ${stats.merged}/${stats.total} 个文件`);
  return stats;
}
