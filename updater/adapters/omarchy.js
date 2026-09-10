// Omarchy（DHH 出品）：官网首页提供 iso.omarchy.org 直链与 SHA256

import { fetchText } from '../lib.js';

export default async function () {
  const html = await fetchText('https://omarchy.org/');
  const m = html.match(/https?:\/\/iso\.omarchy\.org\/(omarchy-([\d.]+)\.iso)/);
  if (!m) return [];
  return [{
    version: m[2],
    lts: false,
    files: [{
      variant: '默认桌面安装镜像',
      arch: 'x86_64',
      mirrors: [{ name: '官方源', url: m[1] }],
      torrent: null,
      checksumUrl: m[1] + '.sha256',
    }],
  }];
}

// EndeavourOS：官网下载页列出当次发布镜像及各国镜像（含国内吉大/交大/清华）
