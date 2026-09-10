// Rocky Linux：中科大 /rocky/ 镜像，与 RHEL 1:1 兼容
import { rhelCompatible } from './rhel-compatible.js';
import { USTC } from '../lib.js';

export default () =>
  rhelCompatible('rocky', { dvd: 'DVD', minimal: 'Minimal', boot: 'Boot (网络安装)' }, USTC);
