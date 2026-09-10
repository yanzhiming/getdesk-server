import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import distrosRouter from './routes/distros.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

app.use('/api', distrosRouter);

// 版本数据由 CNB 流水线定时更新并提交回仓库（见 .cnb.yml / scripts/pipeline-update.sh），
// 服务进程只读 data/distros.json 提供 API，不再内置定时任务

// 单进程部署可设 SERVE_STATIC=1 托管前端构建产物（SPA fallback）；
// 分离部署时不设此变量，后端仅提供 API，静态文件由 nginx/CDN 等独立承载
if (process.env.SERVE_STATIC === '1') {
  const webDist = path.join(__dirname, '../web/dist');
  app.use(express.static(webDist));
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`getdesk server running at http://localhost:${PORT}`);
});
