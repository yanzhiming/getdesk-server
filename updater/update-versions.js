// 自动更新脚本：抓取镜像站公开目录列表，发现每个发行版最新两个稳定版本及其 ISO。
// 防限流策略：抓取源固定用中科大(USTC)（almalinux 例外用官方 repo），
// 每个目录只请求一次、请求间隔 300ms。
// 下载链接架构：适配器只做「版本发现 + 变体/风味识别」，mirrors 字段由 mirrors-merge.js
// 从 Sync-Mirror-ISO 引擎产出的 catalog.json 合入（真实探测链接）；catalog 未命中的
// 文件按 mirrorPath 推导官方 URL 做 HEAD 校验兜底。抓取失败保留原有数据。用法：npm run update
//
// 结构：lib.js 为公共设施；adapters/<slug>.js 为各发行版适配器（注册表见 adapters/index.js）；
// 本文件只负责遍历适配器、合入镜像目录、追加官方源校验、落盘。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ADAPTERS from './adapters/index.js';
import { officialUrlFor, headOk } from './lib.js';
import { mergeMirrors } from './mirrors-merge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, '../data/distros.json');

const adapters = ADAPTERS;
export { adapters };

export async function runUpdate() {
  const distros = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
  for (const d of distros) {
    const adapter = ADAPTERS[d.slug];
    if (!adapter) continue;
    try {
      const versions = await adapter();
      // 丢弃未解析到任何 ISO 的版本：镜像目录可能只有 Beta/快照 ISO（如 Ubuntu 26.10
      // 处于 Beta 阶段、稳定版 ISO 尚未发布），适配器匹配不到时不应写入空 files 的条目，
      // 否则前端会显示一个“没有匹配的镜像”的版本。待正式版 ISO 上线后该版本会自动出现。
      const valid = (versions ?? []).filter((v) => v.files?.length);
      if (valid.length) {
        // 版本级 specs 属于人工维护内容，适配器不产出；替换前先记录下来，
        // 之后按“版本号相同优先、否则按原索引回填”，避免每日更新把它们冲掉
        const prevVersions = d.versions ?? [];
        const prevSpecsByVersion = new Map(
          prevVersions.filter((v) => v.specs).map((v) => [v.version, v.specs])
        );
        const prevSpecsByIndex = prevVersions.filter((v) => v.specs).map((v) => v.specs);
        d.versions = valid.map(({ released, eol, codename, ...v }) => v);
        d.versions.forEach((v, i) => {
          if (v.specs) return;
          const specs = prevSpecsByVersion.get(v.version) ?? prevSpecsByIndex[i];
          if (specs) v.specs = specs;
        });
        console.log(`✓ ${d.slug}: ${valid.map((v) => `${v.version}(${v.files.length} 文件)`).join(', ')}`);
      } else {
        console.warn(`⚠ ${d.slug}: 未发现文件，保留原数据`);
      }
    } catch (e) {
      console.warn(`⚠ ${d.slug}: 抓取失败(${e.message})，保留原数据`);
    }
  }
  // 镜像目录合入：真实探测链接替换盲推表（catalog 不可用时降级，不阻塞更新）
  const mergeStats = await mergeMirrors(distros);

  // 官方源链接兜底：catalog 合入后仍无官方源链接的文件，按 mirrorPath 推导官方 URL，
  // 逐一经 HEAD 校验后追加（并发 4）；catalog 已提供官方源链接（verifiedAt 标记）的跳过
  const tasks = [];
  for (const d of distros) {
    for (const v of d.versions) {
      for (const f of v.files) {
        if (!f.mirrorPath) continue;
        f.mirrors ??= [];
        const url = officialUrlFor(f.mirrorPath);
        if (!url || f.mirrors.some((m) => m.url === url)) continue;
        if (f.mirrors.some((m) => m.verifiedAt && m.name === '官方源')) continue;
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
  console.log(`镜像合入 ${mergeStats.merged}/${mergeStats.total}，官方兜底 ${officialOk}/${tasks.length} 个可达已追加`);
  // mirrorPath 是构造链接用的内部字段，落盘前删除
  for (const d of distros) for (const v of d.versions) for (const f of v.files) delete f.mirrorPath;

  writeFileSync(DATA_FILE, JSON.stringify(distros, null, 2) + '\n');
  console.log('distros.json 已更新');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runUpdate();
}
