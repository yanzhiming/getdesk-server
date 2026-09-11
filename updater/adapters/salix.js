// Salix（基于 Slackware 的简易桌面发行版）：官网下载页列出当前版本的
// 安装版 / Live 版 ISO（SourceForge 直链）与官方 torrent 链接。
import { fetchText, headOk } from '../lib.js';

const PAGE = 'https://www.salixos.org/download.html';

export default async function () {
  const html = await fetchText(PAGE);
  const hrefs = [...new Set([...html.matchAll(/HREF="([^"]+)"/gi)].map((m) => m[1]))];
  const isos = hrefs.filter((u) => /\.iso(\/download)?$/i.test(u));
  if (!isos.length) return [];
  const torrentFor = (iso) => hrefs.find((u) => u.endsWith('/' + iso.replace(/\.iso$/i, '') + '.torrent')) ?? null;
  const verMatch = isos[0].match(/\/files\/([\d.]+)\//);
  const version = verMatch ? verMatch[1] : 'latest';
  const files = [];
  for (const url of isos) {
    // 形如 https://sourceforge.net/projects/salix/files/15.0/salix64-xfce-15.0.iso/download
    const m = url.match(/\/files\/([^/]+)\/([^/]+?)(?:\/download)?$/i);
    const name = m?.[2];
    if (!name) continue;
    const is64 = /salix(?:live)?64/i.test(name);
    const isLive = /salixlive/i.test(name);
    const mirrors = [{ name: '官方源（SourceForge）', url }];
    // 官方镜像（download.salixos.org）可达时额外收录
    const official = 'https://download.salixos.org/' + (is64 ? 'x86_64' : 'i486') + '/' + version + '/iso/' + name;
    if (await headOk(official)) mirrors.push({ name: '官方镜像（download.salixos.org）', url: official });
    files.push({
      variant: (is64 ? '64 位' : '32 位') + ' · ' + (isLive ? 'Live 版' : '安装版'),
      arch: is64 ? 'x86_64' : 'x86',
      mirrors,
      torrent: torrentFor(name),
      checksumUrl: null,
    });
  }
  return files.length ? [{ version, lts: false, files }] : [];
}
