// Zorin OS：官网下载页每个大版本列出官方镜像（含南大/交大等）。
// 从 /os/download/ 定位最新 Core 版目录，再抓取镜像列表页中的 ISO 直链。

import { fetchText } from '../lib.js';

export default async function () {
  const home = await fetchText('https://zorin.com/os/download/');
  const majorM = home.match(/href="\/os\/download\/(\d+)\/core\/"/);
  const coreSec = home.match(/id="core"[\s\S]{0,2500}/)?.[0] ?? '';
  const verM = coreSec.match(/Zorin OS (\d+\.\d+(?:\.\d+)?)/) ?? home.match(/Zorin OS (\d+\.\d+(?:\.\d+)?)/);
  if (!majorM || !verM) return [];
  const html = await fetchText('https://zorin.com/os/download/' + majorM[1] + '/core/');
  const urls = [...new Set([...html.matchAll(/href="(https?:\/\/[^"]+Zorin-OS-[\d.]+-Core-64-bit\.iso)"/g)].map((x) => x[1]))];
  if (!urls.length) return [];
  // 优先国内/国际知名镜像；其余按官方页面顺序补足（至多 6 个）
  const FAVORITES = [
    ['mirrors.nju.edu.cn', '南京大学镜像'],
    ['mirror.sjtu.edu.cn', '上海交大镜像'],
    ['mirrors.edge.kernel.org', 'kernel.org（国际）'],
    ['mirror.kakao.com', 'Kakao（国际）'],
    ['mirror.kumi.systems', 'Kumi（国际）'],
  ];
  const picked = [];
  const hostOf = (u) => { try { return new URL(u).hostname; } catch { return u; } };
  for (const [host, name] of FAVORITES) {
    const u = urls.find((x) => hostOf(x) === host);
    if (u) picked.push({ name, url: u });
  }
  for (const u of urls) {
    if (picked.length >= 6) break;
    if (!picked.some((p) => p.url === u)) picked.push({ name: '官方镜像站', url: u });
  }
  return [{
    version: verM[1],
    lts: false,
    edition: 'Core（标准版）',
    files: [{
      variant: 'Core（标准版）',
      arch: 'amd64',
      mirrors: picked,
      torrent: null,
      checksumUrl: null,
    }],
  }];
}

// Manjaro：官网 x86 下载页直接列出各桌面版 ISO（download.manjaro.org，滚动版按桌面分组）
