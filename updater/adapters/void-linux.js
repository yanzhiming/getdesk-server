// Void Linux（独立自研滚动发行版）：官方 live/current 目录列出各架构与 glibc/musl 的
// Base / XFCE 镜像；国内可选清华、南京大学镜像（逐个 HEAD 校验后收录）。
import { fetchText, headOk } from '../lib.js';

const OFFICIAL = 'https://repo-default.voidlinux.org/live/current/';
const MIRRORS = [
  { name: '清华镜像', base: 'https://mirrors.tuna.tsinghua.edu.cn/voidlinux/live/current/' },
  { name: '南京大学镜像', base: 'https://mirror.nju.edu.cn/voidlinux/live/current/' },
];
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
      const mirrors = [{ name: '官方源', url: OFFICIAL + iso }];
      for (const m of MIRRORS) {
        const url = m.base + iso;
        if (await headOk(url)) mirrors.push({ name: m.name, url });
      }
      list.push({
        variant: flavorLabel(flavor, libc),
        arch,
        mirrors,
        torrent: null,
        checksumUrl: OFFICIAL + 'sha256sum.txt',
      });
    }
  }
  const d = date.slice(0, 4) + '-' + date.slice(4, 6) + '-' + date.slice(6, 8);
  return list.length ? [{ version: 'rolling（' + d + ' 快照）', lts: false, files: list }] : [];
}
