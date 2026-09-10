// Linuxfx（现品牌 Winux）：官网给出 SourceForge 官方镜像文件名

import { fetchText } from '../lib.js';

export default async function () {
  const html = await fetchText('https://www.winux.is/');
  const m = html.match(/projectname=windows-linux&filename=([\w.-]+\.iso)/);
  if (!m) return [];
  const file = m[1];
  const fm = file.match(/^winux-(\d+)\.(\d{2})\.(\d{2})/);
  return [{
    version: fm ? fm[1] + '（' + fm[2] + '.' + fm[3] + '）' : 'latest',
    lts: false,
    files: [{
      variant: 'Windows 风格桌面版',
      arch: 'x86_64',
      mirrors: [
        { name: '官方源（SourceForge）', url: 'https://downloads.sourceforge.net/project/windows-linux/' + file },
        { name: '官方下载页', url: 'https://www.winux.is/download' },
      ],
      torrent: null,
      checksumUrl: null,
    }],
  }];
}
