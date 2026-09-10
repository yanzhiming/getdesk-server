// CachyOS：官网下载页 JSON 内给出各版本直链（desktop/handheld），镜像含南大/中科大

import { fetchText, headOk } from '../lib.js';

export default async function () {
  const html = await fetchText('https://cachyos.org/download');
  const CN = [
    ['mirrors.ustc.edu.cn', '中科大镜像'],
    ['mirror.nju.edu.cn', '南京大学镜像'],
  ];
  const editionMap = { desktop: 'Desktop（桌面版）', handheld: 'Handheld（掌机版）' };
  const out = [];
  for (const m of html.matchAll(/https:\/\/cdn77\.cachyos\.org\/ISO\/(desktop|handheld)\/(\d{6})\/([^"&<]+?\.iso)/g)) {
    const [edition, build, name] = [m[1], m[2], m[3]];
    const rel = '/ISO/' + edition + '/' + build + '/' + name;
    const mirrors = [];
    // 国内镜像可能不同步掌机版，逐个 HEAD 校验后收录
    for (const [host, label] of CN) {
      const u = 'https://' + host + '/cachyos' + rel;
      if (await headOk(u)) mirrors.push({ name: label, url: u });
    }
    mirrors.push({ name: '官方源', url: 'https://cdn77.cachyos.org' + rel });
    out.push({
      variant: editionMap[edition] ?? edition,
      arch: 'x86_64',
      mirrors,
      torrent: null,
      checksumUrl: 'https://cdn77.cachyos.org' + rel + '.sha256',
    });
  }
  return out.length ? [{ version: 'rolling（' + (out[0].mirrors[0].url.match(/\/(\d{6})\//)?.[1] ?? '') + '）', lts: false, files: out }] : [];
}

// Omarchy（DHH 出品）：官网首页提供 iso.omarchy.org 直链与 SHA256
