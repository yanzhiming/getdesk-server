import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cron from 'node-cron';
import distrosRouter from './routes/distros.js';
import { runUpdate } from './updater/update-versions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

app.use('/api', distrosRouter);

// 每天 05:30 自动更新版本数据（失败不影响服务，保留旧数据）
cron.schedule('30 5 * * *', () => {
  console.log('[cron] 开始更新发行版数据…');
  runUpdate()
    .then(() => console.log('[cron] 发行版数据更新完成'))
    .catch((e) => console.error('[cron] 发行版数据更新失败:', e.message));
});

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
