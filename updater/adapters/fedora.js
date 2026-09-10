import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const top2 = (await listDir(USTC, '/fedora/releases/')).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  // spin/原子版 -> [展示名, 抓取的架构列表]（控制请求总数；桌面站不收录 Server）
  const variantDefs = [
    ['Workstation', 'Workstation', ['x86_64', 'aarch64']],
    ['KDE', 'KDE Plasma', ['x86_64']],
    // 原子桌面（不可变）版
    ['Silverblue', 'Silverblue（原子·GNOME）', ['x86_64']],
    ['Kinoite', 'Kinoite（原子·KDE Plasma）', ['x86_64']],
    ['Sericea', 'Sericea（原子·Sway）', ['x86_64']],
    ['Onyx', 'Onyx（原子·Budgie）', ['x86_64']],
    ['COSMIC-Atomic', 'COSMIC Atomic（原子·COSMIC）', ['x86_64']],
  ];
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    for (const [dir, label, arches] of variantDefs) {
      for (const arch of arches) {
        try {
          const dirPath = `/fedora/releases/${v}/${dir}/${arch}/iso/`;
          const { files } = await listDir(USTC, dirPath);
          const iso = files.find((f) => f.endsWith('.iso') && !/netinst/i.test(f));
          if (iso) ver.files.push(buildFile({ variant: label, arch, mirrorPath: dirPath + iso, names: files, dirPath }));
        } catch { /* 该 spin 无此架构则跳过 */ }
      }
    }
    return ver;
  }));
}
