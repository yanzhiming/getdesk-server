// NixOS：官方下载页指向 channels.nixos.org/<稳定通道>/latest-nixos-<类型>-<架构>-linux.iso，
// 自动取当前稳定通道并推算上一通道（NixOS 每年 .05/.11 两个稳定版）。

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
      const base = 'https://channels.nixos.org/nixos-' + ch + '/latest-nixos-' + prof + '-' + arch + '-linux.iso';
      files.push({ variant: label, arch, mirrors: [{ name: '官方源', url: base }], torrent: null, checksumUrl: base + '.sha256' });
    }
    return { version: ch, lts: false, files };
  });
}

// SteamOS：Valve 官方仅提供 Steam Deck 恢复镜像（steamdeck-images.steamos.cloud/recovery/）
