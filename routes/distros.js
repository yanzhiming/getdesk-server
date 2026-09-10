import { Router } from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = Router();

function loadDistros() {
  const raw = readFileSync(path.join(__dirname, '../data/distros.json'), 'utf8');
  return JSON.parse(raw);
}

// 全部发行版（不含文件明细，用于首页列表）
router.get('/distros', (_req, res) => {
  const distros = loadDistros();
  res.json(
    distros.map(({ versions, ...rest }) => ({
      ...rest,
      latestVersion: versions[0]?.version ?? null,
      versionCount: versions.length,
      arches: [...new Set(versions.flatMap((v) => v.files.map((f) => f.arch)))],
    }))
  );
});

// 单个发行版详情（含两个稳定版本的下载文件）
router.get('/distros/:slug', (req, res) => {
  const distro = loadDistros().find((d) => d.slug === req.params.slug);
  if (!distro) return res.status(404).json({ error: 'distro not found' });
  res.json(distro);
});

export default router;
