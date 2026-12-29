/**
 * Publish a frozen snapshot to EdgeOne Makers PostgreSQL through the HTTPS Data API.
 *
 * Default mode is DRY RUN (no writes). Pass --apply to insert a sealed sync_runs
 * row and call the atomic publish_run RPC. Never run --apply against production
 * without explicit confirmation and a verified snapshot.
 *
 * Input: --snapshot <snapshot.json> (default data/pipeline-out/snapshot.json)
 *        or run the offline pipeline automatically when the file is absent.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from '../src/db/env.js';
import { createMakersClient, getMakersConfig, unwrapResult } from '../src/db/makers.js';
import { runFullPipeline } from '../src/pipeline/run.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

export function buildPublicationParts(snapshot) {
  const parts = {};
  for (const distro of snapshot?.distros ?? []) {
    for (const track of distro.tracks ?? []) {
      parts[`${distro.slug}/${track.code}`] = { ...track, slug: distro.slug };
    }
  }
  return parts;
}

export function buildSealedRunPayload(snapshot, { baseEpoch, parentPublicationId, publicationId }) {
  const hash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  const parts = buildPublicationParts(snapshot);
  const requestKey = publicationId ?? snapshot.publicationId;
  return {
    hash,
    requestKey,
    parts,
    row: {
      request_key: requestKey,
      kind: 'collect',
      parent_publication_id: parentPublicationId ?? null,
      base_epoch: baseEpoch ?? 0,
      schema_version: snapshot.schemaVersion ?? '2.0.0',
      expected_parts: Object.keys(parts).length,
      parts,
      state: 'sealed',
      report: { blocked: false, manifestHash: hash },
    },
  };
}

async function loadSnapshot(snapshotPath, { allowGenerate = false } = {}) {
  if (snapshotPath && existsSync(snapshotPath)) return JSON.parse(readFileSync(snapshotPath, 'utf8'));
  if (!allowGenerate) throw new Error(`Snapshot not found: ${snapshotPath}`);
  const fixtures = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/official-32.json'), 'utf8'));
  const summary = await runFullPipeline({ fixtures, offlineOnly: true });
  if (summary.blocked) throw new Error('Offline pipeline result is blocked; refusing to publish');
  return summary.bundle.snapshot;
}

export async function publishToMakers({ db, snapshot, manifestUri = null }) {
  const active = unwrapResult(
    'publications',
    await db.from('publications').select('id, epoch').eq('is_active', true).maybeSingle()
  );
  const payload = buildSealedRunPayload(snapshot, {
    baseEpoch: active?.epoch ?? 0,
    parentPublicationId: active?.id ?? null,
  });

  const existing = unwrapResult(
    'sync_runs',
    await db.from('sync_runs').select('id, state, report').eq('request_key', payload.requestKey).maybeSingle()
  );
  let runId;
  if (existing) {
    if (existing.report?.manifestHash !== payload.hash) {
      throw new Error(`request_key ${payload.requestKey} already exists with a different snapshot hash`);
    }
    runId = existing.id;
  } else {
    const inserted = unwrapResult(
      'sync_runs.insert',
      await db.from('sync_runs').insert(payload.row).select('id').single()
    );
    runId = inserted.id;
  }

  const rpc = await db.rpc('publish_run', {
    p_run_id: runId,
    p_manifest_uri: manifestUri,
    p_manifest_hash: payload.hash,
    p_expected_epoch: active?.epoch ?? 0,
  });
  const rows = unwrapResult('publish_run', rpc);
  const result = Array.isArray(rows) ? rows[0] : rows;
  return { runId, hash: payload.hash, parts: payload.row.expected_parts, baseEpoch: active?.epoch ?? 0, result };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const snapIdx = args.indexOf('--snapshot');
  const explicitSnapshot = snapIdx >= 0;
  const snapshotPath = explicitSnapshot ? args[snapIdx + 1] : join(ROOT, 'data/pipeline-out/snapshot.json');
  const uriIdx = args.indexOf('--manifest-uri');
  const manifestUri = uriIdx >= 0 ? args[uriIdx + 1] : null;
  const loaded = loadLocalEnv({ cwd: ROOT, env: process.env });
  if (loaded.length) console.error(`Loaded environment files: ${loaded.join(', ')}`);

  const snapshot = await loadSnapshot(snapshotPath, { allowGenerate: !explicitSnapshot });
  if (!apply) {
    const payload = buildSealedRunPayload(snapshot, { baseEpoch: 0, parentPublicationId: null });
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          publicationId: snapshot.publicationId,
          manifestHash: payload.hash,
          expectedParts: payload.row.expected_parts,
          distroCount: snapshot.distros?.length ?? 0,
          hint: 'Pass --apply to write a sealed run and call publish_run (requires GETDESK_TOP_* variables).',
        },
        null,
        2
      )
    );
  } else {
    const config = getMakersConfig(process.env);
    if (!config.configured) throw new Error(`Missing Makers env vars: ${config.missing.join(', ')}`);
    const db = createMakersClient(process.env);
    const out = await publishToMakers({ db, snapshot, manifestUri });
    console.log(JSON.stringify({ mode: 'apply', ...out }, null, 2));
  }
}
