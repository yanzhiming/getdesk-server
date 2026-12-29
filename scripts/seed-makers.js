/**
 * Seed Makers PostgreSQL editorial registry (distros, tracks, mirrors).
 *
 * Default mode is DRY RUN: prints the planned counts without connecting to or
 * writing anything. Pass --apply to read existing rows and insert/update.
 *
 * Tracks are taken from the offline pipeline snapshot (data/pipeline-out/snapshot.json),
 * because src/registry/distros.json only carries editorial metadata.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from '../src/db/env.js';
import { createMakersClient, getMakersConfig, unwrapResult } from '../src/db/makers.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function trackModel(distro, track) {
  if (track.code === 'selector' || distro.slug === 'bazzite') return 'selector';
  if (track.code === 'manual' || distro.slug === 'kaihongos') return 'manual';
  return distro.rolling ? 'rolling' : 'fixed';
}

export function buildSeedPlan({ registry, mirrorsConfig, snapshot, existing }) {
  const distrosBySlug = new Map((existing?.distros ?? []).map((d) => [d.slug, d]));
  const tracksByKey = new Map(
    (existing?.tracks ?? []).map((t) => [`${t.distro_id}/${t.code}`, t])
  );
  const mirrorsByCode = new Map((existing?.mirrors ?? []).map((m) => [m.code, m]));

  const plan = { distros: { insert: [], update: [] }, tracks: { insert: [], update: [] }, mirrors: { insert: [], update: [] } };

  for (const d of registry) {
    const editorial = {
      rating: d.rating ?? null,
      ratingNote: d.ratingNote ?? null,
      country: d.country ?? null,
      description: d.description ?? null,
      releaseModel: d.releaseModel ?? null,
      rolling: !!d.rolling,
      tags: d.tags ?? [],
      logo: d.logo ?? null,
      specs: d.editorial?.specs ?? null,
      versionSpecs: d.editorial?.versionSpecs ?? [],
    };
    const row = {
      slug: d.slug,
      name: d.name,
      homepage: d.homepage ?? null,
      enabled: d.enabled !== false,
      editorial,
    };
    if (distrosBySlug.has(d.slug)) {
      plan.distros.update.push({ slug: d.slug, patch: { name: row.name, homepage: row.homepage, enabled: row.enabled, editorial } });
    } else {
      plan.distros.insert.push({ ...row, aliases: [] });
    }
  }

  const snapBySlug = new Map((snapshot?.distros ?? []).map((d) => [d.slug, d]));
  for (const d of registry) {
    const snap = snapBySlug.get(d.slug);
    const distroId = distrosBySlug.get(d.slug)?.id ?? null;
    for (const track of snap?.tracks ?? []) {
      const row = {
        distro_id: distroId,
        distro_slug: d.slug,
        code: track.code,
        label: track.label ?? track.code,
        model: trackModel(d, track),
        enabled: true,
      };
      const key = distroId ? `${distroId}/${track.code}` : null;
      if (key && tracksByKey.has(key)) {
        plan.tracks.update.push({ key: `${d.slug}/${track.code}`, patch: { label: row.label, model: row.model, enabled: true } });
      } else {
        plan.tracks.insert.push(row);
      }
    }
  }

  for (const m of mirrorsConfig?.mirrors ?? []) {
    const row = {
      code: m.code,
      name: m.name,
      host: m.host,
      region: m.region,
      org: m.org,
      operator_key: m.operatorKey,
      enabled: m.enabled !== false,
      max_concurrency: m.maxConcurrency ?? 1,
      daily_limit: m.dailyLimit ?? 10,
      min_interval_ms: m.minIntervalMs ?? 60000,
    };
    if (mirrorsByCode.has(m.code)) {
      plan.mirrors.update.push({ code: m.code, patch: { ...row } });
    } else {
      plan.mirrors.insert.push(row);
    }
  }

  return plan;
}

function summarize(plan) {
  return {
    distros: { insert: plan.distros.insert.length, update: plan.distros.update.length },
    tracks: { insert: plan.tracks.insert.length, update: plan.tracks.update.length },
    mirrors: { insert: plan.mirrors.insert.length, update: plan.mirrors.update.length },
  };
}

async function loadExisting(db) {
  const [distros, tracks, mirrors] = await Promise.all([
    db.from('distros').select('id, slug'),
    db.from('tracks').select('id, distro_id, code'),
    db.from('mirrors').select('id, code'),
  ]);
  return {
    distros: unwrapResult('distros', distros) ?? [],
    tracks: unwrapResult('tracks', tracks) ?? [],
    mirrors: unwrapResult('mirrors', mirrors) ?? [],
  };
}

async function applyPlan(db, plan) {
  const stats = { distroInserts: 0, distroUpdates: 0, trackInserts: 0, trackUpdates: 0, mirrorInserts: 0, mirrorUpdates: 0 };

  for (const row of plan.distros.insert) {
    unwrapResult('distros.insert', await db.from('distros').insert(row).select('id').single());
    stats.distroInserts += 1;
  }
  for (const { slug, patch } of plan.distros.update) {
    unwrapResult('distros.update', await db.from('distros').update(patch).eq('slug', slug).select('id'));
    stats.distroUpdates += 1;
  }

  const distroRows = unwrapResult('distros', await db.from('distros').select('id, slug')) ?? [];
  const distroIdBySlug = new Map(distroRows.map((d) => [d.slug, d.id]));
  const trackRows = unwrapResult('tracks', await db.from('tracks').select('id, distro_id, code')) ?? [];
  const trackIdByKey = new Map(trackRows.map((t) => [`${t.distro_id}/${t.code}`, t.id]));

  for (const row of plan.tracks.insert) {
    const distroId = row.distro_id ?? distroIdBySlug.get(row.distro_slug);
    if (!distroId) throw new Error(`Distro not found for track ${row.distro_slug}/${row.code}`);
    unwrapResult(
      'tracks.insert',
      await db
        .from('tracks')
        .insert({ distro_id: distroId, code: row.code, label: row.label, model: row.model, enabled: row.enabled })
        .select('id')
        .single()
    );
    stats.trackInserts += 1;
  }
  for (const { key, patch } of plan.tracks.update) {
    const [slug, code] = key.split('/');
    const distroId = distroIdBySlug.get(slug);
    const trackId = distroId ? trackIdByKey.get(`${distroId}/${code}`) : null;
    if (!trackId) continue;
    unwrapResult('tracks.update', await db.from('tracks').update(patch).eq('id', trackId).select('id'));
    stats.trackUpdates += 1;
  }

  for (const row of plan.mirrors.insert) {
    unwrapResult('mirrors.insert', await db.from('mirrors').insert(row).select('id').single());
    stats.mirrorInserts += 1;
  }
  for (const { code, patch } of plan.mirrors.update) {
    const { code: _code, ...fields } = patch;
    unwrapResult('mirrors.update', await db.from('mirrors').update(fields).eq('code', code).select('id'));
    stats.mirrorUpdates += 1;
  }

  return stats;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const snapIdx = args.indexOf('--snapshot');
  const snapshotPath = snapIdx >= 0 ? args[snapIdx + 1] : join(ROOT, 'data/pipeline-out/snapshot.json');
  const loaded = loadLocalEnv({ cwd: ROOT, env: process.env });
  if (loaded.length) console.error(`Loaded environment files: ${loaded.join(', ')}`);

  if (!existsSync(snapshotPath)) {
    throw new Error(`Snapshot not found: ${snapshotPath}. Run "npm run pipeline:offline" first.`);
  }
  const registry = readJson(join(ROOT, 'src/registry/distros.json'));
  const mirrorsConfig = readJson(join(ROOT, 'src/registry/mirrors.json'));
  const snapshot = readJson(snapshotPath);
  const config = getMakersConfig(process.env);

  if (!apply) {
    const plan = buildSeedPlan({ registry, mirrorsConfig, snapshot, existing: null });
    console.log(JSON.stringify({ mode: 'dry-run', configured: config.configured, plannedWithoutDiff: summarize(plan), hint: 'Pass --apply to write (requires GETDESK_TOP_* variables).' }, null, 2));
  } else {
    if (!config.configured) throw new Error(`Missing Makers env vars: ${config.missing.join(', ')}`);
    const db = createMakersClient(process.env);
    const existing = await loadExisting(db);
    const plan = buildSeedPlan({ registry, mirrorsConfig, snapshot, existing });
    console.log(JSON.stringify({ mode: 'apply', plan: summarize(plan) }, null, 2));
    const stats = await applyPlan(db, plan);
    console.log(JSON.stringify({ mode: 'apply', applied: stats }, null, 2));
  }
}
