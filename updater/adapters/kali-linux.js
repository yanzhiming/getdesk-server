// Kali：/kali-images/kali-<年.季>/ 平铺，含 .torrent 与 SHA256SUMS

import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const releases = (await listDir(USTC, '/kali-images/')).dirs
    .filter((v) => /^kali-\d{4}\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .slice(0, 2);
  const variantMap = {
    'installer': 'Installer 默认版',
    'installer-netinst': '网络安装 (netinst)',
    'installer-purple': 'Kali Purple（安全工具全家桶）',
    'installer-everything': 'Everything（全部工具）',
  };
  return Promise.all(releases.map(async (dir) => {
    const version = dir.replace('kali-', '');
    const dirPath = `/kali-images/${dir}/`;
    const { files } = await listDir(USTC, dirPath);
    const ver = { version, lts: false, files: [] };
    for (const f of files) {
      const m = f.match(/^kali-linux-[\d.]+-(installer-(?:netinst|purple|everything)|installer)-(amd64|arm64)\.iso$/);
      if (m) ver.files.push(buildFile({
        variant: variantMap[m[1]] ?? m[1], arch: m[2],
        mirrorPath: dirPath + f, names: files, dirPath,
      }));
    }
    return ver;
  }));
}

// Pop!_OS：官方镜像站 iso.pop-os.org/<版本>/<架构>/<显卡>/<构建号>/ 存放 ISO（构建号随发布递增），
// 该站禁止目录列表且部分网络不可直连，无法自动发现最新构建号；
// 数据在 distros.json 中按官方发布链接人工维护（ADAPTERS 中不注册，避免每日告警）。
