import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { readFileSync } from 'node:fs';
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
  const distros = JSON.parse(readFileSync(path.join(__dirname, 'data/distros.json'), 'utf8'));
  const validSlugs = new Set(distros.map((d) => d.slug));

  app.use(express.static(webDist));
  app.get(/^(?!\/api).*/, (req, res) => {
    // 请求根路径或已知发行版 slug 的页面：返回 index.html 让 Vue 接管
    // 其余路径（如不存在的 slug、拼写错误）返回 404，避免搜索引擎索引软 404
    const pathname = req.path.toLowerCase().replace(/^\/|\/$/g, '');
    const knownPages = ['', 'windows', 'tools', 'about', 'desktops', '404'];
    if (pathname && !knownPages.includes(pathname) && !validSlugs.has(pathname)) {
      return res.status(404).sendFile(path.join(webDist, '404.html'), (err) => {
        if (err) res.status(404).json({ error: 'not found' });
      });
    }
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`getdesk server running at http://localhost:${PORT}`);
});
