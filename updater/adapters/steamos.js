// SteamOS：Valve 官方仅提供 Steam Deck 恢复镜像（steamdeck-images.steamos.cloud/recovery/）

import { listDir } from '../lib.js';

export default async function () {
  const HOST = 'https://steamdeck-images.steamos.cloud';
  const { files } = await listDir(HOST, '/recovery/');
  const recs = files.map((f) => f.match(/^steamdeck-recovery-(\d+)\.img\.(bz2|zip)$/)).filter(Boolean);
  const n = recs.reduce((a, r) => Math.max(a, Number(r[1])), 0);
  if (!n) return [];
  return [{
    version: 'SteamOS 3（Steam Deck 恢复镜像）',
    lts: false,
    files: ['zip', 'bz2'].map((ext) => ({
      variant: '出厂恢复镜像 (.img.' + ext + ')',
      arch: 'x86_64',
      mirrors: [{ name: '官方源', url: HOST + '/recovery/steamdeck-recovery-' + n + '.img.' + ext }],
      torrent: null,
      checksumUrl: null,
    })),
  }];
}

// CachyOS：官网下载页 JSON 内给出各版本直链（desktop/handheld），镜像含南大/中科大
