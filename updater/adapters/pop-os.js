// Pop!_OS：官方镜像站 iso.pop-os.org/<版本>/<架构>/<显卡>/<构建号>/ 存放 ISO（构建号随发布递增），
// 该站禁止目录列表且部分网络不可直连，无法自动发现最新构建号；
// 数据在 distros.json 中按官方发布链接人工维护（ADAPTERS 中不注册，避免每日告警）。

import { listDir, buildFile, top2ByMajor } from '../lib.js';

export default async function () {
  const base = 'https://pop.system76.io';
  const { files } = await listDir(base, '/');
  const gpuLabel = { intel: 'Intel 核显版', nvidia: 'NVIDIA 版', amd: 'AMD 版' };
  const isos = files.filter((f) => /^pop-os_\d{2}\.\d{2}_amd64(?:_(intel|nvidia|amd))?_\d+\.iso$/.test(f));
  const top2 = top2ByMajor(isos.map((f) => f.match(/^pop-os_(\d{2}\.\d{2})_/)[1])).slice(0, 2);
  return top2.map((v) => {
    const ver = { version: v, lts: /\.04$/.test(v), files: [] };
    for (const f of isos) {
      const m = f.match(/^pop-os_(\d{2}\.\d{2})_amd64(?:_(intel|nvidia|amd))?_(\d+)\.iso$/);
      if (m && m[1] === v) ver.files.push(buildFile({
        variant: gpuLabel[m[2]] ?? '通用版',
        arch: 'amd64',
        mirrorPath: `/${f}`,
        names: files,
        dirPath: '/',
        mirrors: [{ name: '官方', url: `${base}/${f}` }],
      }));
    }
    return ver;
  });
}

// CentOS Stream：/centos-stream/<N>-stream/BaseOS/<架构>/iso/，latest 链接指向当前快照
