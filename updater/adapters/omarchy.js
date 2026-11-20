// Omarchy（DHH 出品）：官网首页提供 iso.omarchy.org 直链与 SHA256

import { fetchText } from '../lib.js';

export default async function () {
  const html = await fetchText('https://omarchy.org/');
  // 文件名形如 omarchy-4.5.0-x86.iso / omarchy-4.5.0-aarch64.iso（早期版本不带架构后缀）；
  // 页面可能给出绝对或站内相对链接，统一补全官方域名，保证产出绝对 URL
  const matches = [...html.matchAll(/href="([^"]*omarchy-([\d.]+)(?:-(x86|aarch64|amd64|arm64))?\.iso)"/g)];
  if (!matches.length) return [];
  const seen = new Set();
  const files = [];
  for (const [, raw, version, archTag] of matches) {
    const url = /^https?:\/\//.test(raw) ? raw : `https://iso.omarchy.org/${raw.replace(/^\/+/, '')}`;
    if (seen.has(url)) continue;
    seen.add(url);
    files.push({
      variant: '默认桌面安装镜像',
      arch: archTag === 'aarch64' || archTag === 'arm64' ? 'arm64' : 'x86_64',
      mirrors: [{ name: '官方源', url }],
      torrent: null,
      checksumUrl: url + '.sig',
    });
  }
  return [{ version: matches[0][2], lts: false, files }];
}
