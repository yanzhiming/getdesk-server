import { USTC, listDir, buildFile, top2ByMajor } from '../lib.js';

export default async function () {
  // 最新版：中科大 debian-cd（安装盘 + live 盘两个目录）
  // 上一大版本：国内镜像不保留，走官方归档 cdimage.debian.org（node 直连失败时 curl 兜底）
  const versions = [];
  {
    const root = '/debian-cd/';
    const dirs = (await listDir(USTC, root)).dirs.filter((v) => /^\d+\.\d+\.\d+$/.test(v));
    const newest = top2ByMajor(dirs)[0];
    if (newest) {
      const ver = { version: newest.split('.').slice(0, 2).join('.'), lts: true, files: [] };
      for (const [sub, variant, arch] of [
        [`/${newest}/amd64/iso-cd/`, 'DVD (netinst 推荐)', 'amd64'],
        [`/${newest}/arm64/iso-cd/`, 'DVD (netinst 推荐)', 'arm64'],
        [`/${newest}/amd64/iso-dvd/`, 'DVD (完整 DVD-1)', 'amd64'],
      ]) {
        try {
          const dirPath = root + sub.slice(1);
          const { files } = await listDir(USTC, dirPath);
          const iso = files.find((f) => /netinst\.iso$|DVD-1\.iso$/.test(f));
          if (iso) ver.files.push(buildFile({ variant, arch, mirrorPath: dirPath + iso, names: files, dirPath }));
        } catch { /* 目录不存在则跳过 */ }
      }
      try {
        const dirPath = `${root}${newest}-live/amd64/iso-hybrid/`;
        const { files } = await listDir(USTC, dirPath);
        // 文件名格式: debian-live-13.6.0-amd64-gnome.iso（架构在前、桌面在后）
        for (const [desk, label] of [
          ['gnome', 'GNOME'], ['kde', 'KDE Plasma'], ['xfce', 'XFCE'],
          ['cinnamon', 'Cinnamon'], ['mate', 'MATE'],
        ]) {
          const iso = files.find((f) => f.endsWith(`-amd64-${desk}.iso`));
          if (iso) ver.files.push(buildFile({
            variant: `Live (${label} 桌面)`, arch: 'amd64',
            mirrorPath: dirPath + iso, names: files, dirPath,
          }));
        }
      } catch { /* 跳过 */ }
      versions.push(ver);
    }
  }
  {
    const base = 'https://cdimage.debian.org';
    const root = '/cdimage/archive/';
    try {
      const dirs = (await listDir(base, root)).dirs.filter((v) => /^\d+\.\d+\.\d+$/.test(v));
      // 归档里也存着当前大版本的旧小版本（13.0~13.5），要排除已收录的大版本后取最高
      const taken = new Set(versions.map((x) => x.version.split('.')[0]));
      const prev = dirs
        .filter((v) => !taken.has(v.split('.')[0]))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
      if (prev) {
        const ver = { version: prev.split('.').slice(0, 2).join('.'), lts: true, files: [] };
        for (const [sub, variant, arch] of [
          [`/${prev}/amd64/iso-cd/`, 'DVD (netinst 推荐)', 'amd64'],
          [`/${prev}/arm64/iso-cd/`, 'DVD (netinst 推荐)', 'arm64'],
          [`/${prev}/amd64/iso-dvd/`, 'DVD (完整 DVD-1)', 'amd64'],
        ]) {
          try {
            const dirPath = root + sub.slice(1);
            const { files } = await listDir(base, dirPath);
            const iso = files.find((f) => /netinst\.iso$|DVD-1\.iso$/.test(f));
            if (iso) ver.files.push(buildFile({
              variant, arch, mirrorPath: dirPath + iso, names: files, dirPath,
              mirrors: [{ name: '官方归档', url: base + dirPath + iso }],
            }));
          } catch { /* 目录不存在则跳过 */ }
        }
        if (ver.files.length) versions.push(ver);
      }
    } catch (e) {
      console.warn(`  debian 归档抓取失败: ${e.message}`);
    }
  }
  return versions;
}
