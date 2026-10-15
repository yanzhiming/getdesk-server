// Pop!_OS：官方镜像站 iso.pop-os.org/<版本>/<架构>/<显卡>/<构建号>/ 存放 ISO（构建号随发布递增）。
// 该站禁止目录列表（根目录 403）、无 latest 符号链接、也无版本 API，无法枚举发现；
// 采用「构建号递增探测」自动化：以 SEEDS 中各产品线已知存在的构建号为基线向上 HEAD 探测，
// 同时对尚未发布的大版本探测其「构建号 1」是否出现。除首次接入登记基线外无需人工维护。

import { headOk, sleep } from '../lib.js';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = 'https://iso.pop-os.org';
// 与 lib.js 的目录请求限速保持一致
const DELAY_MS = 300;

// 基线持久化：流水线每次进程重启都会重置内存中的 SEEDS，导致超过 MAX_WALK 的构建号跳跃被漏抓。
// 将最新基线落盘到 data/，跨运行保留，确保每次只从最新处向前探测少量请求。
const STATE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../data/.pop-os-baseline.json');

function loadSeeds() {
  const base = {
    '24.04': { amd64: { generic: 27, nvidia: 27 }, arm64: { generic: 3, nvidia: 3 } },
    '22.04': { amd64: { intel: 58, nvidia: 58 } },
  };
  try {
    if (existsSync(STATE_FILE)) {
      const saved = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
      for (const [v, arches] of Object.entries(saved)) {
        if (!base[v]) base[v] = {};
        for (const [arch, gpus] of Object.entries(arches)) {
          if (!base[v][arch]) base[v][arch] = {};
          Object.assign(base[v][arch], gpus);
        }
      }
    }
  } catch (e) {
    console.warn('  pop-os: 读取基线失败，使用内置默认值', e.message);
  }
  return base;
}

// 各产品线已知存在的构建号基线（探测上限内自动向上跟进；新大版本发现后自动登记并落盘）
const SEEDS = loadSeeds();
// 尚未发布的大版本候选：探测其 amd64/generic 构建号 1 是否出现
const CANDIDATE_MAJORS = ['25.04', '25.10', '26.04'];
// 单条产品线在基线之上最多探测的构建号个数
const MAX_WALK = 15;

const isoUrl = (v, arch, gpu, n) => `${BASE}/${v}/${arch}/${gpu}/${n}/pop-os_${v}_${arch}_${gpu}_${n}.iso`;

// variant 标签与既有数据保持一致，避免前端展示漂移
const VARIANT = {
  amd64: { generic: 'Generic（Intel/AMD 标准安装）', intel: 'Intel/AMD 版', nvidia: 'NVIDIA 版（预装闭源驱动）', amd: 'AMD 版' },
  arm64: { generic: 'Generic（ARM64）', intel: 'Intel 核显版（ARM64）', nvidia: 'NVIDIA 版（ARM64）', amd: 'AMD 版（ARM64）' },
};

// 探测某产品线的最新构建号：首个 404 即止（构建号连续递增、旧构建不删除）。
// 种子本身不存在（组合从未发布/已变更布局）返回 null，由调用方跳过。
async function latestBuild(v, arch, gpu, seed) {
  let latest = null;
  for (let n = seed; n <= seed + MAX_WALK; n++) {
    const ok = await headOk(isoUrl(v, arch, gpu, n));
    await sleep(DELAY_MS);
    if (ok) {
      latest = n;
      continue;
    }
    if (latest !== null) break; // 已找到存在区间，404 即到顶
    return null; // 种子本身不存在
  }
  return latest;
}

export default async function () {
  // 新大版本发现：候选版本的构建号 1 出现即视为已发布
  for (const v of CANDIDATE_MAJORS) {
    if (SEEDS[v]) continue;
    if (await headOk(isoUrl(v, 'amd64', 'generic', 1))) {
      console.log(`  pop-os: 发现新大版本 ${v}，纳入跟踪`);
      SEEDS[v] = { amd64: { generic: 1, nvidia: 1 }, arm64: { generic: 1, nvidia: 1 } };
    }
    await sleep(DELAY_MS);
  }

  const versions = [];
  for (const [v, arches] of Object.entries(SEEDS)) {
    const files = [];
    for (const [arch, gpus] of Object.entries(arches)) {
      for (const [gpu, seed] of Object.entries(gpus)) {
        const n = await latestBuild(v, arch, gpu, seed);
        if (n == null) continue;
        if (n !== seed) console.log(`  pop-os: ${v}/${arch}/${gpu} 构建号 ${seed} → ${n}`);
        SEEDS[v][arch][gpu] = n; // 回写基线，下次运行从最新处继续
        files.push({
          variant: VARIANT[arch]?.[gpu] ?? gpu,
          arch,
          mirrors: [{ name: '官方源', url: isoUrl(v, arch, gpu, n) }],
          torrent: null,
          checksumUrl: null,
        });
      }
    }
    if (files.length) versions.push({ version: v, lts: /\.04$/.test(v), files });
  }
  // 落盘最新基线，供下次运行从最新处继续探测（避免跨运行重置导致漏抓）
  try {
    mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(SEEDS, null, 2));
  } catch (e) {
    console.warn('  pop-os: 保存基线失败', e.message);
  }
  // 只保留最新两个大版本（与其它适配器的 top2 策略一致）
  return versions
    .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))
    .slice(0, 2);
}
