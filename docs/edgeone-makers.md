# EdgeOne Makers PostgreSQL 接入与部署指南

本文对应 GetDesk 后端 v2（仓库 `getdesk/server`，分支 `refactor/backend-v2`）。

| 项目 | 值 |
| --- | --- |
| EdgeOne Makers 项目名 | `getdesktop` |
| 数据库 ID | `makers-n1xmvehc` |
| 变量前缀 | `GETDESK_TOP` |
| SDK | `@edgeone/makers-pg@0.0.2`（HTTPS Data API） |
| 访问模式 | 云函数服务端使用 `GETDESK_TOP_SECRET_KEY`（`service_role`），仅访问 `public` schema |

> 官方文档：<https://cloud.tencent.com/document/product/1552/142058>
> 权限与安全：<https://cloud.tencent.com/document/product/1552/142056>
> 管理与限制：<https://cloud.tencent.com/document/product/1552/142057>

## 1. 当前实现范围

已完成（本地离线可验证）：

- `src/db/makers.js`：Makers 客户端封装、环境变量校验、只读健康检查。
- `src/db/makers-repository.js`：只读数据访问层，从当前活动发布读取 `publication_items`，叠加 `distros` 编辑信息、`blocks` 实时撤回和 `artifact_mirrors` 探测健康状态。
- `cloud-functions/api/health.js`：`GET /api/health`，只读检查连接与 `publications` 表。
- `cloud-functions/api/[[default]].js`：`/api/*` 公共查询 API（发行版列表/详情、镜像列表、解析下载）。
- `scripts/check-makers.js`：本地只读连接检查。
- `scripts/build-sql.js`：合并两份迁移并生成控制台分片脚本。
- `scripts/seed-makers.js`：初始化 `distros` / `tracks` / `mirrors`（默认 dry-run，`--apply` 才写入）。
- `scripts/publish-makers.js`：通过 Data API 写入 sealed `sync_runs` 并调用 `publish_run` RPC（默认 dry-run，`--apply` 才写入）。
- `src/functions/api.js`：支持异步仓库；Makers 写接口尚未实现时内部写 API 返回 `501 not_implemented`。

尚未完成 / 需要云端确认：

- 控制台项目绑定、重新部署与远程数据库实际连通性验证（本机没有 `GETDESK_TOP_*` 变量）。
- 真实探测任务写入 `artifact_mirrors` / `mirror_probes`；当前未探测镜像不会被当作可直链。
- 归一化写入 `releases` / `artifacts` / `artifact_mirrors`：当前发布只写 `sync_runs` / `publications` / `publication_items`，所以 release/artifact/binding 级实时 block 需要归一化表有对应行后才能映射；track 级 block 依赖 `tracks` 已初始化。
- 通过 `/api/internal/*` 的写入协议接入 Makers（目前返回 501，发布暂用脚本或后续管理接口）。

## 2. 部署根目录确认（重要）

EdgeOne Makers 的云函数路由基于**项目根目录**下的 `cloud-functions/` 目录生成：

- `cloud-functions/api/health.js` → `/api/health`
- `cloud-functions/api/[[default]].js` → `/api/*`

当前工作区结构：

```text
GetDesk/
├── server/   ← 独立 Git 仓库 getdesk/server，根目录已有 cloud-functions/
└── web/      ← 独立 Git 仓库 getdesk/web（前端，Gemini 负责）
```

结论与操作要求：

1. **云函数项目根目录必须是 `server/`**（即 `cloud-functions/` 的上一级目录），不要指向 `web/`。
2. **不要**在 `web/` 中创建 `cloud-functions/`，也不要覆盖 Nuxt / Vite 前端配置；前端继续独立构建部署。
3. 在 EdgeOne 控制台确认：项目 `getdesktop` → 项目设置 / Git 仓库绑定 → 根目录应为 `server` 仓库根（或一个直接包含 `cloud-functions/` 的目录）。
4. 如果控制台当前绑定的是 `getdesk-web` 仓库，则本次新增的两个云函数不会被部署。需要把绑定切换到 `getdesk/server`，或为后端单独建一个 Makers 项目并绑定同一个数据库 `makers-n1xmvehc`。
5. 本地无法读取控制台配置，以上第 3–4 步**需人工在控制台确认后再部署**。未经确认不要部署生产或修改生产数据库。

## 3. 绑定数据库并注入环境变量

1. 进入 EdgeOne Makers 控制台 → 存储 → PostgreSQL → 数据库 `makers-n1xmvehc`。
2. 左侧「项目绑定」→ 选择项目 `getdesktop` → 变量前缀填写 `GETDESK_TOP` → 绑定。
3. **重新部署项目**，环境变量才会注入。绑定后自动注入：

   | 变量 | 说明 |
   | --- | --- |
   | `GETDESK_TOP_URL` | Data API 地址 |
   | `GETDESK_TOP_PUBLISHABLE_KEY` | 公钥 `pk_`（浏览器端可用；当前服务端读路径不依赖它） |
   | `GETDESK_TOP_SECRET_KEY` | 私钥 `sk_`（**仅服务端**，绕过 RLS） |

4. 不要使用 `VITE_`、`NEXT_PUBLIC_`、`PUBLIC_`、`REACT_APP_` 等前端框架前缀作为绑定前缀，否则私钥可能被打入前端构建产物。`GETDESK_TOP` 是安全的。
5. 本地开发：复制 `.env.example` 为 `.env.local`，填入控制台「概览 / 项目绑定」里显示的真实值。`.env.local` 已被 `.gitignore` 忽略。
6. 若私钥泄露：在数据库详情页重置私钥，并重新部署所有绑定项目、更新本地 `.env.local`。

安全约束：

- `GETDESK_TOP_SECRET_KEY` 只允许出现在云函数服务端 / 本地脚本环境中，禁止写入前端、日志、接口响应或 Git。
- 健康检查与 API 错误响应不会返回密钥；本地检查脚本只显示掩码。
- 新表默认不向 `anon` / `authenticated` 授权；公共 API 由云函数使用私钥访问，浏览器不直接连库。
- `publish_run` 已 `REVOKE ... FROM PUBLIC`，并在 `service_role` 角色存在时显式授予 `EXECUTE`。

## 4. 初始化数据库结构

### 4.1 脚本说明

`src/db/migrations/` 下：

| 文件 | 用途 |
| --- | --- |
| `001_init.sql` | 13 张表、约束、索引 |
| `002_rpc_publish.sql` | 原子发布函数 `publish_run` 与权限 |
| `init.sql` | 两份迁移的合并完整脚本（约 15,232 字符），用于 `psql` / CI / 本地 PostgreSQL |
| `init.console.part1.sql` | 控制台 SQL 编辑器第 1 段（9,837 字符） |
| `init.console.part2.sql` | 控制台 SQL 编辑器第 2 段（3,490 字符） |

> EdgeOne Makers SQL 编辑器限制：单次最长 **10,000 字符**、不支持顶层 `BEGIN` / `COMMIT` / `ROLLBACK`、最多返回前 200 行。
> 因此**不要**把 `init.sql` 整段粘贴到控制台，请按顺序执行 `init.console.part1.sql`、`init.console.part2.sql`。

修改 `001_init.sql` 或 `002_rpc_publish.sql` 后重新生成：

```bash
npm run sql:build
```

### 4.2 控制台执行步骤

1. 打开数据库 `makers-n1xmvehc` → 左侧 **SQL 编辑器**。
2. 粘贴 `src/db/migrations/init.console.part1.sql` 全文并运行（在**全新空库**上执行；表已存在时会报重复创建错误）。
3. 粘贴 `src/db/migrations/init.console.part2.sql` 全文并运行，创建 `publish_run` 函数。
4. 在「表结构」中确认 13 张表存在：`distros`、`tracks`、`mirrors`、`sync_runs`、`source_observations`、`releases`、`artifacts`、`entrypoints`、`artifact_mirrors`、`mirror_probes`、`publications`、`publication_items`、`blocks`。

本地 PostgreSQL 或 CI 可直接执行 `init.sql`，或运行 `npm run test:postgres`（需要 `GETDESK_TEST_DATABASE_URL`，测试在临时 schema 内执行并回滚）。

## 5. 初始化编辑数据（distros / tracks / mirrors）

`publish_run` 发布时会按 `distros.slug` 和 `tracks.code` 关联 `publication_items`，因此发布前必须先写入发行版、产品线和镜像注册表。

```bash
# 1. 生成离线流水线快照（data/pipeline-out/ 已被 gitignore）
npm run pipeline:offline

# 2. 预览计划插入的数据规模（默认 dry-run，不连接数据库、不写入）
npm run seed:makers

# 3. 确认无误后写入（需要 GETDESK_TOP_* 环境变量；会修改数据库，先确认目标库）
npm run seed:makers -- --apply
```

说明：

- `distros` 来自 `src/registry/distros.json`；`editorial` 字段保存评分、简介、标签、logo、规格等展示元数据。
- `tracks` 来自离线快照中的产品线；`mirrors` 来自 `src/registry/mirrors.json`。
- 脚本按 `slug` / `(distro_id, code)` / `code` 对比已有记录，只做插入或更新，不删除现有数据。

## 6. 发布真实数据

发布脚本默认 dry-run：

```bash
# 预览快照指纹、分片数量（不写入）
npm run publish:makers

# 写入 sealed sync_runs 并调用 publish_run RPC
npm run publish:makers -- --apply
```

脚本行为：

1. 读取快照（默认 `data/pipeline-out/snapshot.json`；不存在时会运行离线流水线）。
2. 查询当前活动发布，取得 `baseEpoch` 与父发布 ID。
3. 写入 `sync_runs`（`state = 'sealed'`，`report.blocked = false`，`report.manifestHash = 快照哈希`）。
4. 调用 `db.rpc('publish_run', { p_run_id, p_manifest_uri, p_manifest_hash, p_expected_epoch })`。
5. 发布成功返回 `publicationId`、`epoch`、`manifestHash`；并发冲突会返回 `epoch_conflict`，不会覆盖已有发布。

> 注意：离线流水线使用 `tests/fixtures/official-32.json` 样本，仅用于验证链路。**不要把离线样本当作已核验的线上版本数据发布到生产**；生产发布应使用经过真实采集/核验的冻结快照，并在执行前人工确认。

## 7. 本地连接检查

```bash
cp .env.example .env.local
# 编辑 .env.local，填入 GETDESK_TOP_URL 与 GETDESK_TOP_SECRET_KEY
npm run check:makers
```

脚本会依次尝试 `.env.local`、`.env`，只读查询 `publications` 表。成功示例：

```json
{
  "prefix": "GETDESK_TOP",
  "config": {
    "url": "https://...",
    "publishableKey": "pk_***xx",
    "secretKey": "sk_***xx",
    "missing": []
  },
  "status": 200,
  "ok": true,
  "service": "getdesk-api",
  "database": {
    "configured": true,
    "reachable": true,
    "authorized": true,
    "publicationsTable": true,
    "latestPublication": null,
    "activePublication": null
  },
  "checkedAt": "..."
}
```

常见失败：

| 现象 | 原因 / 处理 |
| --- | --- |
| `missing: ["GETDESK_TOP_URL", "GETDESK_TOP_SECRET_KEY"]` | 未绑定项目/未重新部署，或本地 `.env.local` 未填写 |
| `code: "42P01"` / `publicationsTable: false` | 尚未执行初始化 SQL |
| `code: "API_KEY_INVALID"` | 密钥错误或数据库不匹配；检查 URL 与密钥是否来自同一数据库 |
| `code: "DATABASE_UNAVAILABLE"` | 网络或数据库不可用；免费版长期无请求可能暂停，需在控制台恢复 |
| `code: "PGRST202"` | 调用 RPC 时函数不存在或 schema cache 未刷新，确认已执行 part2 |

## 8. 云函数接口

部署并绑定后：

| 路由 | 说明 |
| --- | --- |
| `GET /api/health` | 只读健康检查，成功 200，未配置/不可用 503 |
| `GET /api/distros` | 当前活动发布的发行版摘要（已应用撤回 block） |
| `GET /api/distros/:slug` | 单个发行版详情（tracks / releases / artifacts / locations） |
| `GET /api/artifacts/:id/mirrors` | 文件的可展示镜像列表（已过滤撤回 binding） |
| `GET /api/artifacts/:id/resolve?publication=...` | 解析下载动作：`direct` / `official_page` / `unavailable` |
| `/api/internal/*` | 内部写接口；需要 `GETDESK_INTERNAL_TOKEN`，Makers 仓库暂返回 501 |

读路径说明：

- 活动发布：`publications.is_active = true` → `publication_items`（按 `distro_slug` 聚合 track payload）。
- 展示元数据：`distros`（`enabled = true`）；`editorial` 缺失时回退到 slug/name。
- 撤回覆盖：`blocks.lifted_at IS NULL`，支持 track / release / artifact / binding 四级；track 级依赖 `tracks` 已初始化，其余级别依赖归一化表存在对应行。
- 镜像健康：`artifact_mirrors`（`retired_at IS NULL`）按 URL 覆盖 `last_result` / `last_ok_at` / `valid_until`。
- 直链解析严格要求：未撤回、无摘要冲突、身份匹配、`last_result = reachable`、`last_ok_at` 在 24 小时内、`valid_until` 未过期。未探测（`unknown`）镜像不会生成直链，而是返回 `official_page` 让用户去官方入口。
- 过期发布：请求携带的 `publication` 与当前活动发布不一致时返回 `409 stale_publication`。

## 9. 测试

```bash
npm test                 # 全部离线测试（含 Makers 客户端/仓库/云函数模拟 Data API 测试）
npm run sql:build        # 重新生成 init.sql 与控制台分片
npm run check:makers     # 需要真实 GETDESK_TOP_* 环境变量
npm run test:postgres    # 需要本地 PostgreSQL 与 GETDESK_TEST_DATABASE_URL
```

当前环境未提供本地 PostgreSQL 客户端与 `GETDESK_TEST_DATABASE_URL`，因此 `npm run test:postgres` 尚未在本机执行；数据库迁移逻辑此前已在本地 PostgreSQL 验证通过，新增的 `service_role` 条件授权块不依赖本地角色存在。

## 10. 上线前检查清单

- [ ] 控制台确认项目根目录指向 `server/`（包含 `cloud-functions/`），且没有覆盖前端配置。
- [ ] 数据库 `makers-n1xmvehc` 已绑定项目，前缀为 `GETDESK_TOP`，已重新部署。
- [ ] 在 SQL 编辑器依次执行 `init.console.part1.sql`、`init.console.part2.sql`，13 张表存在。
- [ ] `npm run seed:makers -- --apply` 已写入 distros / tracks / mirrors（先 dry-run 核对）。
- [ ] `npm run check:makers` 返回 `ok: true`、`publicationsTable: true`。
- [ ] 部署后访问 `/api/health` 返回 200 且 `ok: true`。
- [ ] 已通过人工确认的快照执行 `npm run publish:makers -- --apply`，`/api/distros` 返回数据。
- [ ] 确认未探测镜像返回 `official_page`，没有编造直链或校验值。
- [ ] 确认 `GETDESK_TOP_SECRET_KEY` 未出现在 Git、前端产物、日志和接口响应中。
