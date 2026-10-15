// 发行版适配器注册表：slug → 适配器。
// 每个适配器一个文件，单独维护各自的抓取逻辑；新增发行版时：
//   1. 新建 adapters/<slug>.js（导出 default async function，返回版本数组）
//   2. 在下方注册表中登记
//   3. 在 data/distros.json 中补上发行版元信息（名称、描述、tags、logo 等）
import ubuntu from './ubuntu.js';
import debian from './debian.js';
import fedora from './fedora.js';
import rockyLinux from './rocky-linux.js';
import almalinux from './almalinux.js';
import openSuse from './opensuse.js';
import mint from './linux-mint.js';
import arch from './arch-linux.js';
import centosStream from './centos-stream.js';
import gentoo from './gentoo.js';
import mageia from './mageia.js';
import kdeNeon from './kde-neon.js';
import pureos from './pureos.js';
import bazzite from './bazzite.js';
import popOs from './pop-os.js';
import vanillaOs from './vanilla-os.js';
import deepin from './deepin.js';
import kali from './kali-linux.js';
import elementaryOs from './elementary-os.js';
import zorinOs from './zorin-os.js';
import manjaro from './manjaro.js';
import solus from './solus.js';
import garuda from './garuda.js';
import mxLinux from './mx-linux.js';
import openKylin from './openkylin.js';
import nixos from './nixos.js';
import steamos from './steamos.js';
import cachyos from './cachyos.js';
import omarchy from './omarchy.js';
import endeavouros from './endeavouros.js';
import tuxedoOs from './tuxedo-os.js';
import linuxfx from './linuxfx.js';
import ghostbsd from './ghostbsd.js';
import nomadbsd from './nomadbsd.js';
import reactos from './reactos.js';
import haiku from './haiku.js';
import voidLinux from './void-linux.js';
import salix from './salix.js';
import gxdeOs from './gxde-os.js';

const ADAPTERS = {
  ubuntu,
  debian,
  fedora,
  // 故意休眠（搁置）：暂不符合桌面发行收录标准，勿擅自接线或删除
  'rocky-linux': rockyLinux,
  almalinux, // 故意休眠（搁置）
  opensuse: openSuse,
  'linux-mint': mint,
  // 故意休眠（搁置）：暂不符合桌面发行收录标准，勿擅自接线或删除
  'arch-linux': arch,
  'centos-stream': centosStream,
  gentoo, // 故意休眠（搁置）
  mageia, // 故意休眠（搁置）
  'kde-neon': kdeNeon,
  pureos, // 故意休眠（搁置）：暂不符合桌面发行收录标准，勿擅自接线或删除
  'vanilla-os': vanillaOs,
  deepin,
  'kali-linux': kali,
  // bazzite：ISO 经 Cloudflare 防护分发无法直链探测，以 GitHub 最新 release tag 维护版本号
  bazzite,
  // pop-os：官方镜像站禁止目录列表，适配器用「构建号递增探测」自动跟进最新构建
  'pop-os': popOs,
  'elementary-os': elementaryOs,
  'zorin-os': zorinOs,
  manjaro,
  solus,
  garuda,
  'mx-linux': mxLinux,
  openkylin: openKylin,
  nixos,
  steamos, // 故意休眠（搁置）：暂不符合桌面发行收录标准，勿擅自接线或删除
  cachyos,
  omarchy,
  endeavouros,
  'tuxedo-os': tuxedoOs,
  linuxfx,
  // BSD 桌面发行版与深开鸿
  ghostbsd,
  nomadbsd,
  // kaihongos（深开鸿 KaihongOS）：下载页为登录态 SPA 无稳定接口，版本人工维护于数据文件
  // Clear Linux OS：官网 clearlinux.org 与 CDN download.clearlinux.org 国内不可达，
  // 无可用抓取源，保留 JSON 内官方下载页入口，暂不自动更新
  reactos,
  haiku,
  'void-linux': voidLinux,
  salix,
  'gxde-os': gxdeOs,
};

export default ADAPTERS;
