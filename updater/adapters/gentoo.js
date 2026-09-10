// Gentoo：滚动构建，/gentoo/releases/amd64/autobuilds/current-install-amd64-minimal/

import { USTC, listDir, buildFile } from '../lib.js';

export default async function () {
  const dirPath = '/gentoo/releases/amd64/autobuilds/current-install-amd64-minimal/';
  const { files } = await listDir(USTC, dirPath);
  const iso = files.filter((f) => /^install-amd64-minimal-[\dTZ]+\.iso$/.test(f)).sort().pop();
  return [{
    version: 'rolling (latest)',
    lts: false,
    files: iso ? [buildFile({ variant: '最小安装 (minimal)', arch: 'amd64', mirrorPath: dirPath + iso, names: files, dirPath })] : [],
  }];
}



// ---------- 官方下载页适配器（无公开目录列表或镜像源单一，直接解析官方页面/站点） ----------

// elementary OS：官网首页内嵌当前版本的下载对话框，提供各架构的
// 官方 CDN 签名直链与 magnet 种子。签名链接会随页面更新轮换，需每次更新时重新抓取。
