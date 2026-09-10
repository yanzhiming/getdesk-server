// OpenHarmony（开源鸿蒙）：华为云开源镜像站版本目录（LTS + Release，排除 Beta）。
// 提供开发板标准系统镜像（DAYU200 / DAYU600）与 SDK；同名带日期后缀的为最新构建。
import { listDir, sleep } from '../lib.js';

const ROOT = 'https://repo.huaweicloud.com';
const BASE_PATH = '/openharmony/os';

function latestOf(files, base) {
  const dated = files.filter((f) => new RegExp(`^${base}_(\\d{8})\\.tar\\.gz$`).test(f)).sort();
  return dated.at(-1) ?? (files.includes(base + '.tar.gz') ? base + '.tar.gz' : null);
}

export default async function () {
  const all = (await listDir(ROOT, BASE_PATH + '/')).dirs
    .filter((d) => /^\d/.test(d) && !/Beta/i.test(d));
  const latest = [...all].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  const lts = all.filter((d) => /LTS/.test(d))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  const picks = [...new Set([latest, lts].filter(Boolean))].slice(0, 2);

  const out = [];
  for (const v of picks) {
    const dirPath = `${BASE_PATH}/${v}/`;
    const { files } = await listDir(ROOT, dirPath);
    await sleep(300);
    const ver = { version: v, lts: /LTS/.test(v), files: [] };
    const items = [
      ['dayu200_standard_arm32_rom', '标准系统镜像（DAYU200 开发板）', 'arm32'],
      ['dayu600_standard_arm32_rom', '标准系统镜像（DAYU600 开发板）', 'arm32'],
      ['ohos-sdk-windows_linux-public', 'SDK（Windows/Linux）', 'x86_64'],
    ];
    for (const [base, label, arch] of items) {
      const f = latestOf(files, base);
      if (!f) continue;
      ver.files.push({
        variant: label,
        arch,
        mirrors: [{ name: '华为云开源镜像（官方）', url: ROOT + dirPath + f }],
        torrent: null,
        checksumUrl: ROOT + dirPath + f + '.sha256',
      });
    }
    if (ver.files.length) out.push(ver);
  }
  // 开鸿（KaihongOS）发行版无公开直链，以跳转其官网下载页的方式收录，
  // 与其他下载项一样出现在版本列表中
  if (out.length) {
    out[0].files.push({
      variant: '开鸿 KaihongOS（官网下载页）',
      arch: 'x86_64',
      mirrors: [{ name: '开鸿开发服务平台', url: 'https://developer.kaihong.com/freedownload' }],
      torrent: null,
      checksumUrl: null,
    });
  }
  return out;
}
