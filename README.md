# getdesk server — 操作系统下载站后端

[getdesk.top](https://getdesk.top) 的后端，提供发行版版本数据的查询 API，并从国内镜像站自动抓取各 Linux 发行版最新稳定版本的 ISO 直链、SHA256 校验与种子。

基于 **Node.js + Express**，与前端（[getdesk/web](https://cnb.cool/yanzhiming/getdesk/web)）完全前后端分离。

## API

| 接口 | 说明 |
|---|---|
| `GET /api/distros` | 全部发行版摘要：元信息 + 最新版本号 + 版本数 + 架构列表 |
| `GET /api/distros/:slug` | 单个发行版详情，含各版本的下载文件（变体、架构、镜像列表、种子、校验地址）；不存在返回 404 |

已开启 CORS（`Access-Control-Allow-Origin: *`），任意域名的前端均可直连。

## 快速开始

```bash
npm install
npm start        # 生产启动，默认端口 3000（PORT 环境变量可改）
npm run dev      # 开发模式（文件变更自动重启）
```

## 版本数据自动更新

`updater/` 为各发行版实现独立适配器，从中科大/清华等镜像站的公开目录列表中发现最新两个稳定大版本及其 ISO。

数据更新由 **CNB 流水线**驱动（`.cnb.yml`），服务进程本身不内置定时任务：

- **定时触发**：每天北京时间 05:30（UTC 21:30）自动执行
- **push 触发**：代码推送后立即刷新一次
- 流水线流程：`npm ci` → `npm run update` → 数据有变化则以机器人身份提交回 `main`（提交信息带 `[ci skip]` 防循环触发），见 `scripts/pipeline-update.sh`
- 单发行版抓取失败保留其旧数据，不影响其他发行版

手动执行（本地或流水线外）：

```bash
npm run update
```

抓取策略：顺序请求 + 间隔 300ms + 失败重试，避免触发镜像站限流。桌面定位：不收录 Server 类镜像；Ubuntu 官方风味版（Kubuntu、Ubuntu MATE、Ubuntu Studio 等 10 个）与 Fedora 原子桌面版（Silverblue、Kinoite 等 5 个）均已收录。镜像站没有的官方归档源，逐一经 HEAD 校验后追加「官方源」链接。

数据落盘于 `data/distros.json`，API 每次请求实时读取，更新后即时生效、无需重启。

## 部署形态

- **分离部署（默认）**：后端仅提供 API，前端静态资源由 nginx / CDN 独立承载
- **单进程部署**：设 `SERVE_STATIC=1`，自动托管 `../web/dist` 构建产物并提供 SPA 回退

## 目录结构

```
server/
├── index.js                    # 入口：路由挂载、CORS、可选静态托管
├── routes/distros.js           # API 路由
├── scripts/pipeline-update.sh  # CNB 流水线：更新数据并提交回仓库
├── .cnb.yml                    # 流水线配置（定时 + push 触发）
├── updater/
│   ├── update-versions.js      # 更新主流程（遍历适配器、官方源校验、落盘）
│   ├── lib.js                  # 公共设施：抓取/解析/镜像源表/官方源推导
│   └── adapters/               # 各发行版适配器，一发行版一文件，可单独维护
│       ├── index.js            #   注册表：slug → 适配器
│       └── <slug>.js           #   如 ubuntu.js、fedora.js（30 个）
└── data/distros.json           # 版本数据（流水线自动更新）
```

## 许可

[MITNC-1.0（MIT + NO CLAUDE License）](./LICENSE)

注意：本站仅提供指向官方/教育网镜像的下载导航，不存储任何文件；各发行版名称与镜像内容归其各自项目所有。
