// NomadBSD：官网下载页直接列出持久 U 盘镜像（FreeBSD 基座，UFS/ZFS，lzma 压缩），
// 版本随 FreeBSD 大版本不定期发布，取最新一版
import { fetchText } from '../lib.js';

const PAGE = 'https://nomadbsd.org/download/';

export default async function () {
  const html = await fetchText(PAGE);
  const files = [...html.matchAll(/href="(nomadbsd-[^"']+\.img\.lzma)"/g)].map((m) => m[1]);
  if (!files.length) return [];
  const versions = [...new Set(
    files.map((f) => f.match(/^nomadbsd-([\w.-]+?)\.amd64\./)?.[1]).filter(Boolean)
  )].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const ver = versions[0];
  if (!ver) return [];
  const builds = [['ufs', '持久 U 盘镜像（UFS）'], ['zfs', '持久 U 盘镜像（ZFS）']];
  const out = [];
  for (const [key, label] of builds) {
    const f = `nomadbsd-${ver}.amd64.${key}.img.lzma`;
    if (!files.includes(f)) continue;
    out.push({
      variant: label,
      arch: 'amd64',
      mirrors: [{ name: '官方源', url: PAGE + f }],
      torrent: null,
      checksumUrl: PAGE + f + '.sha256',
    });
  }
  return out.length ? [{ version: ver, lts: false, files: out }] : [];
}
