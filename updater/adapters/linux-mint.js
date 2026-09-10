// Linux Mint：一个发行版两条产品线——主线（/stable/，基于 Ubuntu）与 LMDE（/debian/，基于 Debian）

import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const deskName = { cinnamon: 'Cinnamon', mate: 'MATE', xfce: 'XFCE' };

  async function mainline() {
    const top2 = (await listDir(USTC, '/linuxmint-cd/stable/')).dirs
      .filter((v) => /^\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .slice(0, 2);
    return Promise.all(top2.map(async (v) => {
      const dirPath = `/linuxmint-cd/stable/${v}/`;
      const { files } = await listDir(USTC, dirPath);
      const ver = { version: v, lts: true, edition: '主线版（基于 Ubuntu）', files: [] };
      for (const f of files) {
        const m = f.match(/linuxmint-[\d.]+-(cinnamon|mate|xfce)-64bit\.iso$/);
        if (m) ver.files.push(buildFile({
          variant: deskName[m[1]], arch: 'amd64', mirrorPath: dirPath + f, names: files, dirPath,
        }));
      }
      return ver;
    }));
  }

  async function lmde() {
    const { files } = await listDir(USTC, '/linuxmint-cd/debian/');
    const isos = files.filter((f) => /^lmde-(\d+)-cinnamon-(32|64)bit\.iso$/.test(f));
    const top2 = isos.map((f) => f.match(/^lmde-(\d+)-/)[1]).sort((a, b) => b - a).slice(0, 2);
    const dirPath = '/linuxmint-cd/debian/';
    return top2.map((n) => {
      const iso = isos.find((f) => f === `lmde-${n}-cinnamon-64bit.iso`);
      return {
        version: `LMDE ${n}`,
        lts: false,
        edition: 'LMDE（基于 Debian）',
        files: iso ? [buildFile({ variant: 'Cinnamon', arch: 'amd64', mirrorPath: dirPath + iso, names: files, dirPath })] : [],
      };
    });
  }

  const [main, lmdeVersions] = await Promise.all([mainline(), lmde()]);
  return [...main, ...lmdeVersions];
}
