import { USTC, sleep, listDir, buildFile, top2ByMajor } from '../lib.js';

export default async function () {
  const top2 = top2ByMajor((await listDir(USTC, '/ubuntu-releases/')).dirs
    .filter((v) => /^\d{2}\.\d{2}(\.\d+)?$/.test(v)));
  // 未发布版本（如 26.10 处于 Beta）目录只有带 -beta- 的快照 ISO，正则匹配不到，
  // 此时不应写入一个 files 为空的版本条目，返回 null 由下方 filter 丢弃；
  // 待正式版稳定 ISO 上线后该版本会自动出现。
  const main = (await Promise.all(top2.map(async (v) => {
    const dirPath = `/ubuntu-releases/${v}/`;
    const { files } = await listDir(USTC, dirPath);
    // 目录里可能同时有原始版与点版本 ISO（26.04 与 26.04.1），每个架构只保留文件名最新的
    const byArch = new Map();
    for (const f of files) {
      const m = f.match(/^ubuntu-[\d.]+-desktop-(amd64|arm64)\.iso$/);
      if (m && (!byArch.has(m[1]) || f > byArch.get(m[1]))) byArch.set(m[1], f);
    }
    if (!byArch.size) return null;
    const ver = { version: v, lts: /\d+[02468]\.04/.test(v), edition: '主线版（GNOME 桌面）', files: [] };
    for (const [arch, f] of byArch) {
      ver.files.push(buildFile({ variant: 'Desktop', arch, mirrorPath: dirPath + f, names: files, dirPath }));
    }
    return ver;
  }))).filter(Boolean);

  // 官方风味版：/ubuntu-cdimage/<flavor>/releases/<版本>/release/
  // （26.10 等未发布版本目录只有 snapshot-N/ 快照，ISO 正则不匹配会被自然跳过）
  const flavors = [
    ['kubuntu', 'Kubuntu（KDE Plasma）'],
    ['xubuntu', 'Xubuntu（XFCE）'],
    ['lubuntu', 'Lubuntu（LXQt 轻量）'],
    ['ubuntukylin', '优麒麟（Ubuntu Kylin）'],
    ['ubuntu-budgie', 'Ubuntu Budgie（Budgie 桌面）'],
    ['ubuntu-mate', 'Ubuntu MATE（MATE 桌面）'],
    ['ubuntustudio', 'Ubuntu Studio（创作·KDE Plasma）'],
    ['ubuntucinnamon', 'Ubuntu Cinnamon（Cinnamon 桌面）'],
    ['ubuntu-unity', 'Ubuntu Unity（Unity 桌面）'],
    ['edubuntu', 'Edubuntu（教育版·GNOME）'],
  ];
  // 顺序抓取 + 失败重试：并发请求尖峰易触发镜像站限流，导致风味版静默丢失
  const flavorVersions = [];
  for (const [dir, label] of flavors) {
    try {
      const top = top2ByMajor((await listDir(USTC, `/ubuntu-cdimage/${dir}/releases/`)).dirs
        .filter((v) => /^\d{2}\.\d{2}(\.\d+)?$/.test(v)));
      for (const v of top) {
        const dirPath = `/ubuntu-cdimage/${dir}/releases/${v}/release/`;
        let files;
        try {
          ({ files } = await listDir(USTC, dirPath));
        } catch {
          await sleep(1500);
          ({ files } = await listDir(USTC, dirPath));
        }
        // 目录里可能同时有原始版与点版本（26.04 与 26.04.1），取最新的
        const iso = files.filter((f) => new RegExp(`^${dir}-[\\d.]+-desktop-amd64\\.iso$`).test(f)).sort().pop();
        if (!iso) continue;
        flavorVersions.push({
          // 版本号以实际选中的 ISO 文件名为准（目录名可能是原始版号）
          version: iso.match(/-([\d.]+)-desktop/)[1], lts: /\d+[02468]\.04/.test(v), edition: label,
          files: [buildFile({ variant: 'Desktop', arch: 'amd64', mirrorPath: dirPath + iso, names: files, dirPath })],
        });
      }
    } catch (e) {
      console.warn(`⚠ ubuntu 风味版 ${dir}: 抓取失败(${e.message})，本次跳过`);
    }
  }

  return [...main, ...flavorVersions.filter(Boolean)];
}
