// AlmaLinux：中科大/清华均无 almalinux，抓取源直接用官方 repo；下载链接同样只有官方
import { rhelCompatible } from './rhel-compatible.js';

export default () =>
  rhelCompatible('almalinux', { dvd: 'DVD', minimal: 'Minimal', boot: 'Boot (网络安装)' }, 'https://repo.almalinux.org');
