// PureOS：downloads.pureos.net，<版本>/gnome/<日期>/

import { listDir, buildFile } from '../lib.js';

export default async function () {
  const PURE = 'https://downloads.pureos.net';
  const top2 = (await listDir(PURE, '/')).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    for (const ed of ['gnome', 'gnome-oem']) {
      try {
        const dated = (await listDir(PURE, `/${v}/${ed}/`)).dirs.sort();
        const latest = dated.at(-1);
        if (!latest) continue;
        const dirPath = `/${v}/${ed}/${latest}/`;
        const { files } = await listDir(PURE, dirPath);
        const iso = files.find((f) => f.endsWith('.iso'));
        if (iso) ver.files.push(buildFile({
          variant: ed === 'gnome' ? 'Live (GNOME)' : 'Live (GNOME, OEM 预装)',
          arch: 'amd64',
          mirrorPath: dirPath + iso, names: files, dirPath,
          mirrors: [{ name: '官方源', url: PURE + dirPath + iso }],
        }));
      } catch { /* 跳过 */ }
    }
    return ver;
  }));
}

// Vanilla OS：GitHub Releases（跳过 rc/beta；兼容新旧资产命名）
