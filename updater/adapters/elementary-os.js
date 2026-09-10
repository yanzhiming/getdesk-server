// elementary OS：官网首页内嵌当前版本的下载对话框，提供各架构的
// 官方 CDN 签名直链与 magnet 种子。签名链接会随页面更新轮换，需每次更新时重新抓取。

import { fetchText } from '../lib.js';

export default async function () {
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
