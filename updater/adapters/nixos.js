// NixOS：官方下载页指向 channels.nixos.org/<稳定通道>/latest-nixos-<类型>-<架构>-linux.iso，
// 自动取当前稳定通道并推算上一通道（NixOS 每年 .05/.11 两个稳定版）。
// 国内镜像（清华/南大等）收录 nixos-images/<通道>/ 同名文件，链接由 mirrors-merge.js
// 从 catalog 合入（文件名不含版本号，靠 mirrorPath 中的通道目录区分）。

import { fetchText } from '../lib.js';

export default async function () {
  const html = await fetchText('https://nixos.org/download/');
  const m = html.match(/channels\.nixos\.org\/(nixos-(\d{2}\.(0[15]|11)))\/latest-nixos-graphical-x86_64-linux\.iso/);
  if (!m) return [];
  const ver = m[2];
  const [yy, mm] = ver.split('.').map(Number);
  const prevVer = mm === 5 ? String(yy - 1).padStart(2, '0') + '.11' : String(yy).padStart(2, '0') + '.05';
  const channels = [...new Set([ver, prevVer])];
  return channels.map((ch) => {
    const files = [];
    for (const [prof, label, arch] of [
      ['graphical', 'GNOME 图形化安装', 'x86_64'],
      ['graphical', 'GNOME 图形化安装', 'aarch64'],
      ['minimal', 'Minimal 最小安装', 'x86_64'],
    ]) {
      const name = 'latest-nixos-' + prof + '-' + arch + '-linux.iso';
      files.push({
        variant: label,
        arch,
        // 镜像站相对路径（/nixos-images/<通道>/<文件>），供 catalog 合入与官方兜底使用
        mirrorPath: '/nixos-images/nixos-' + ch + '/' + name,
        mirrors: [{ name: '官方源', url: 'https://channels.nixos.org/nixos-' + ch + '/' + name }],
        torrent: null,
        checksumUrl: 'https://channels.nixos.org/nixos-' + ch + '/' + name + '.sha256',
      });
    }
    return { version: ch, lts: false, files };
  });
}

// SteamOS：Valve 官方仅提供 Steam Deck 恢复镜像（steamdeck-images.steamos.cloud/recovery/）
