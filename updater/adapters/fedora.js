import { FEDORA_DESKTOPS, fedoraVariant } from '../../src/adapters/_desktopVariants.js';
import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const top2 = (await listDir(USTC, '/fedora/releases/')).dirs
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => b - a)
    .slice(0, 2);
  const groups = [...FEDORA_DESKTOPS.keys(), 'Spins', 'Labs'];
  return Promise.all(top2.map(async (v) => {
    const ver = { version: v, lts: false, files: [] };
    for (const dir of groups) {
      for (const arch of ['x86_64', 'aarch64']) {
        try {
          const dirPath = `/fedora/releases/${v}/${dir}/${arch}/iso/`;
          const { files } = await listDir(USTC, dirPath);
          for (const iso of files) {
            if (!iso.endsWith('.iso') || /netinst/i.test(iso)) continue;
            const variant = fedoraVariant(dir, null, iso);
            if (variant) ver.files.push(buildFile({ variant, arch, mirrorPath: dirPath + iso, names: files, dirPath }));
          }
        } catch { /* 该 spin 无此架构则跳过 */ }
      }
    }
    return ver;
  }));
}
