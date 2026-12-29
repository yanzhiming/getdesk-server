# 桌面镜像核对记录

核对日期为 2026-12-29。范围为站内 32 个发行版的桌面安装介质，按各采集器已有的稳定版本和滚动发布范围筛选。文件数来自本次本地快照，包含保留的历史记录，不含仅提供种子或网页入口的项目。官网列出文件不代表已实测每个镜像站的可用性。

| 官方来源 | 文件数 | 核对结果 |
|---|---:|---|
| [CachyOS](https://cachyos.org/download/) | 2 | 官网列出 Desktop、Handheld 两版。镜像目录本次未能连接，沿用已收录文件。 |
| [Linux Mint](https://mirrors.edge.kernel.org/linuxmint/debian/) | 12 | 主线 Cinnamon、MATE、Xfce 均有，补 LMDE 6 的 32 位 Cinnamon。 |
| [MX Linux](https://sourceforge.net/projects/mx-linux/files/Final/) | 4 | 核对 Xfce、Xfce AHS、KDE、Fluxbox 四种 ISO。 |
| [Pop!_OS](https://system76.com/pop/) | 8 | 核对系统下载页及构建 API。保留 Generic 和 NVIDIA 两类、两种架构。 |
| [Debian GNU/Linux](https://cdimage.debian.org/debian-cd/current/) | 26 | 当前安装盘覆盖六种架构，另有 Edu、Mac 和九种 Live，保留旧版归档。 |
| [Zorin OS](https://zorin.com/os/download/) | 3 | 补 Education 和 Lite，保留 Core。Pro 需购买。 |
| [Fedora](https://fedoraproject.org/releases.json) | 84 | 按子版本区分 Spins 和 Labs，兼容新旧 Atomic 名称。 |
| [EndeavourOS](https://endeavouros.com/download/) | 1 | 官网当前安装镜像为 Titan-Nova。 |
| [Ubuntu](https://cdimage.ubuntu.com/) | 31 | 补主线 ARM64、RISC-V 和 amd64v3、Xubuntu Minimal 及官方风味的第二个发布系列。 |
| [Manjaro Linux](https://manjaro.org/products/download/x86) | 5 | 官网 x86 下载页列出 KDE、Xfce、GNOME、Cinnamon、i3。 |
| [Bazzite](https://bazzite.gg/) | 10 | 从硬件选择器核对十种稳定 Live 镜像。只有官方校验文件匹配文件名才收录，独立于 GitHub 更新标签。 |
| [Omarchy](https://omarchy.org/) | 3 | 保留 x86_64、ARM64 和 Snapdragon 三种。 |
| [openSUSE](https://get.opensuse.org/leap/16.1/) | 35 | 补 Leap Immutable、OEM、其他架构，以及 Tumbleweed 安装、Live、救援和 OEM 镜像。 |
| [NixOS](https://nixos.org/download/) | 4 | 图形安装和最小安装各有两种架构。 |
| [TUXEDO OS](https://os.tuxedocomputers.com/) | 1 | current 指向滚动构建，保留带构建号的文件。 |
| [Void Linux](https://voidlinux.org/download/) | 14 | 核对 Base、Xfce、glibc、musl 和 Asahi。树莓派磁盘映像不计入桌面 ISO。 |
| [elementary OS](https://elementary.io/) | 0 | 官网有 AMD64 和 ARM64，直链带临时路径，保留官网选择器。 |
| [Garuda Linux](https://iso.builds.garudalinux.org/iso/garuda/) | 10 | 采集器由四个分支扩展到十个。部分构建沿用基线，未逐个刷新日期。 |
| [KDE neon](https://neon.kde.org/download) | 4 | 核对 User Desktop、Bigscreen。移动版与开发构建未新增。 |
| [Kali Linux](https://cdimage.kali.org/kali-2026.4/) | 5 | 保留五个直链，另列四个只有 BT 种子的 Live 和 Everything 下载入口。 |
| [openKylin（开放麒麟）](https://cdimage.openkylin.top/3.0/) | 5 | 核对 Desktop、AgentOS，排除 Alpha、Beta、Embedded 和 Server。 |
| [Vanilla OS](https://api.github.com/repos/Vanilla-OS/live-iso/releases/latest) | 2 | 稳定版包含 AMD64 和 ARM64。 |
| [Solus](https://downloads.getsol.us/isos/2026-04-18/) | 4 | 核对 Budgie、GNOME、Plasma、Xfce。 |
| [Winux 11](https://www.winux.is/download) | 1 | 从官网和 SourceForge 发布目录交叉确认 Winux ISO 和种子。 |
| [deepin（深度）](https://cdimage.deepin.com/releases/25.3.0/) | 4 | 采集器补 loong64、riscv64，四种架构与官网一致。 |
| [GXDE OS](https://repo.gxde.top/ISO/25.5/) | 6 | 补海思 9000C 和盘古 M900 专用镜像，保留四种通用架构。 |
| [Salix](https://salixos.org/download/) | 4 | 安装版和 Live 各有 32 位和 64 位。 |
| [ReactOS](https://api.github.com/repos/reactos/reactos/releases/latest) | 1 | 官方稳定发布资产为 i386 ZIP，排除源码。 |
| [Haiku](https://www.haiku-os.org/get-haiku/) | 2 | 核对 x86 GCC2H 和 x86_64 Anyboot。 |
| [GhostBSD](https://www.ghostbsd.org/download) | 2 | 核对默认版与 Xfce。 |
| [深开鸿 KaihongOS](https://developer.kaihong.com/freedownload) | 0 | 公开页面未提供可核实的镜像清单，保留需登录入口，版本仍待人工确认。 |
| [NomadBSD](https://nomadbsd.org/download/) | 10 | 核对最近两个系列的 amd64、i386、Mac 及 UFS、ZFS 组合。 |

## 补充来源

- [Zorin Lite](https://help.zorin.com/docs/getting-started/getting-zorin-os-lite/)
- [Tumbleweed](https://get.opensuse.org/tumbleweed/)
- [Debian Live](https://cdimage.debian.org/debian-cd/current-live/amd64/iso-hybrid/)
- [Ubuntu 其他架构](https://cdimage.ubuntu.com/releases/26.10/release/)
- [Xubuntu Minimal](https://cdimage.ubuntu.com/xubuntu/releases/26.10/release/)
- [Winux 发布目录](https://sourceforge.net/projects/windows-linux/files/11.26-noble-lts/)
- [Bazzite 选择器脚本](https://bazzite.gg/content/themes/betheme-child/script136.js)
- [Bazzite 校验文件示例](https://download.bazzite.gg/bazzite-stable-live-amd64.iso-CHECKSUM)

本地更新使用 tests/fixtures/official-32.json 中保存的官方页面摘录，国内镜像来自 Sync-Mirror-ISO 目录。离线测试不会自动刷新上游页面。
