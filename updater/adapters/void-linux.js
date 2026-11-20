// Void Linux（独立自研滚动发行版）：官方 live/current 目录列出各架构与 glibc/musl 的
// Base / XFCE 镜像；国内镜像（清华/南大等）收录 voidlinux/live/<构建日期>/ 同名文件，
// 链接由 mirrors-merge.js 从 catalog 合入。
import { fetchText } from '../lib.js';

const OFFICIAL = 'https://repo-default.voidlinux.org/live/current/';
// 目标组合：架构 → 展示名与 arch 字段
const TARGETS = [
  ['x86_64', 'x86_64', 'glibc'],
  ['x86_64-musl', 'x86_64', 'musl'],
  ['i686', 'x86', 'glibc'],
  ['aarch64', 'arm64', 'glibc'],
];
// 展示名：musl 变体在名称后标注，glibc 不标注
const FLAVORS = ['base', 'xfce'];
const flavorLabel = (flavor, libc) => {
  const base = flavor === 'base' ? 'Base（命令行）' : 'XFCE 桌面';
  if (libc !== 'musl') return base;
  return flavor === 'base' ? 'Base（musl）' : 'XFCE 桌面（musl）';
};

export default async function () {
  const html = await fetchText(OFFICIAL);
  const files = [...new Set([...html.matchAll(/href="([^"]+\.iso)"/g)].map((m) => m[1].split('/').pop()))];
  if (!files.length) return [];
  const dates = [...new Set(files.map((f) => f.match(/-(\d{8})-/)?.[1]).filter(Boolean))].sort();
  const date = dates.at(-1);
  const list = [];
  for (const [token, arch, libc] of TARGETS) {
    for (const flavor of FLAVORS) {
      const iso = 'void-live-' + token + '-' + date + '-' + flavor + '.iso';
      if (!files.includes(iso)) continue;
      list.push({
        variant: flavorLabel(flavor, libc),
        arch,
        // 镜像站相对路径（/voidlinux/live/<构建日期>/<文件>），供 catalog 合入与官方兜底使用
        mirrorPath: '/voidlinux/live/' + date + '/' + iso,
        mirrors: [{ name: '官方源', url: OFFICIAL + iso }],
        torrent: null,
        checksumUrl: OFFICIAL + 'sha256sum.txt',
      });
    }
  }
  const d = date.slice(0, 4) + '-' + date.slice(4, 6) + '-' + date.slice(6, 8);
  return list.length ? [{ version: 'rolling（' + d + ' 快照）', lts: false, files: list }] : [];
}
