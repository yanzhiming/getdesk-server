import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeDistroResults } from '../../src/pipeline/merge.js';
import { validateBatch } from '../../src/pipeline/validate.js';
import { buildSnapshot } from '../../src/pipeline/snapshot.js';
import { buildQualityReport, formatQualityReportMarkdown } from '../../src/pipeline/report.js';
import { MemoryRepository } from '../../src/db/repository.js';
import { createApiHandler } from '../../src/functions/api.js';
import { convertLegacyDistros } from '../../scripts/import-legacy.js';

test('merge keeps previous track on failure and removes track on withdrawn', () => {
  const prev = {
    ubuntu: {
      slug: 'ubuntu',
      tracks: {
        mainline: { code: 'mainline', status: 'complete', releases: [{ versionKey: '26.04.1', buildKey: 'none', channel: 'stable', sortKey: [26, 4, 1], artifacts: [] }] },
        kubuntu: { code: 'kubuntu', status: 'complete', releases: [{ versionKey: '26.04.1', buildKey: 'none', channel: 'stable', sortKey: [26, 4, 1], artifacts: [] }] },
      },
    },
  };

  const { state, decisions } = mergeDistroResults(prev, [
    {
      slug: 'ubuntu',
      tracks: [
        { code: 'mainline', status: 'withdrawn', releases: [] },
        { code: 'kubuntu', status: 'unavailable', releases: [], errors: ['timeout'] },
      ],
    },
  ]);

  assert.equal(state.ubuntu.tracks.mainline.status, 'withdrawn');
  assert.equal(state.ubuntu.tracks.mainline.releases.length, 0);
  assert.equal(state.ubuntu.tracks.kubuntu.releases.length, 1);
  assert.ok(decisions.some((d) => d.track === 'kubuntu' && d.action === 'kept_previous'));
});

test('validateBatch blocks empty batch and quarantines digest conflicts', () => {
  const empty = validateBatch([]);
  assert.equal(empty.blocked, true);

  const conflict = validateBatch([{
    slug: 'demo',
    tracks: [{
      code: 'mainline',
      status: 'complete',
      releases: [{
        versionKey: '1.0',
        versionRaw: '1.0',
        buildKey: 'none',
        channel: 'stable',
        supportKind: 'standard',
        sortKey: [1, 0],
        artifacts: [{
          variant: 'Desktop',
          arch: 'x86_64',
          medium: 'desktop_iso',
          filename: 'demo-1.0.iso',
          digests: [
            { algorithm: 'sha256', scope: 'download', digest: 'a'.repeat(64) },
            { algorithm: 'sha256', scope: 'download', digest: 'b'.repeat(64) },
          ],
        }],
      }],
    }],
  }]);
  assert.equal(conflict.blocked, false);
  assert.deepEqual(conflict.quarantinedTracks, ['demo/mainline']);
});

test('legacy importer converts all 32 distros without forging probe success', () => {
  const legacy = JSON.parse(readFileSync(new URL('../../data/distros.json', import.meta.url), 'utf8'));
  const { state, stats } = convertLegacyDistros(legacy);
  assert.equal(stats.distros, 32);
  assert.ok(stats.releases >= 60);

  const registry = JSON.parse(readFileSync(new URL('../../src/registry/distros.json', import.meta.url), 'utf8'));
  const bundle = buildSnapshot({ publicationId: 'pub-test-1', generatedAt: '2026-12-30T00:00:00Z', registryDistros: registry, mergedState: state });
  assert.equal(bundle.manifest.distroCount, 32);
  assert.equal(bundle.legacyDistros.length, 32);

  const report = buildQualityReport({ publicationId: 'pub-test-1', generatedAt: '2026-12-30T00:00:00Z', mergedState: state });
  assert.equal(report.metrics.distroCount, 32);
  const md = formatQualityReportMarkdown(report);
  assert.ok(md.includes('GetDesk 数据质量报告'));
});

test('Cloud Functions API enforces auth, idempotent parts, epoch locking, and live block (410)', async () => {
  const repo = new MemoryRepository();
  const api = createApiHandler({ repo, internalToken: 'secret-token' });

  // Anonymous internal call rejected
  const unauth = await api({ method: 'POST', path: '/api/internal/runs', body: { requestKey: 'r1' } });
  assert.equal(unauth.status, 401);

  const authHeaders = { Authorization: 'Bearer secret-token' };
  const created = await api({ method: 'POST', path: '/api/internal/runs', headers: authHeaders, body: { requestKey: 'run-1', expectedParts: 1 } });
  assert.equal(created.status, 201);
  const runId = created.body.id;

  // Idempotent part upload & conflict detection
  const partOk = await api({ method: 'PUT', path: `/api/internal/runs/${runId}/parts/ubuntu`, headers: authHeaders, body: { records: [{ a: 1 }] } });
  assert.equal(partOk.status, 201);
  const partDup = await api({ method: 'PUT', path: `/api/internal/runs/${runId}/parts/ubuntu`, headers: authHeaders, body: { records: [{ a: 1 }] } });
  assert.equal(partDup.status, 200);
  assert.equal(partDup.body.idempotent, true);
  const partConflict = await api({ method: 'PUT', path: `/api/internal/runs/${runId}/parts/ubuntu`, headers: authHeaders, body: { records: [{ a: 2 }] } });
  assert.equal(partConflict.status, 409);

  // Seal & publish with epoch check
  assert.equal((await api({ method: 'POST', path: `/api/internal/runs/${runId}/seal`, headers: authHeaders })).status, 200);
  const badEpoch = await api({ method: 'POST', path: `/api/internal/runs/${runId}/publish`, headers: authHeaders, body: { manifestHash: 'h1', expectedEpoch: 99 } });
  assert.equal(badEpoch.status, 409);
  const published = await api({ method: 'POST', path: `/api/internal/runs/${runId}/publish`, headers: authHeaders, body: { manifestHash: 'h1', expectedEpoch: 0 } });
  assert.equal(published.status, 200);
  assert.equal(published.body.publication.epoch, 1);

  // Seed artifact & verify resolve -> official fallback -> live block (410)
  repo.seedSnapshot({
    distros: [{
      slug: 'ubuntu',
      name: 'Ubuntu',
      homepage: 'https://ubuntu.com/',
      releases: [{
        trackCode: 'mainline',
        versionKey: '26.04.1',
        versionRaw: '26.04.1',
        artifacts: [{
          filename: 'ubuntu-26.04.1-desktop-amd64.iso',
          arch: 'x86_64',
          digests: [],
          locations: [{ mirrorCode: 'nju', url: 'https://mirrors.nju.edu.cn/ubuntu-releases/26.04.1/ubuntu-26.04.1-desktop-amd64.iso', linkKind: 'direct_file', probeStatus: 'reachable', lastOkAt: new Date().toISOString() }],
        }],
      }],
    }],
  });

  const [artifactId] = repo.artifacts.keys();
  const rOk = await api({ method: 'GET', path: `/api/artifacts/${artifactId}/resolve` });
  assert.equal(rOk.status, 200);
  assert.equal(rOk.body.action, 'direct');
  const resolveArch = arch => api({ method: 'GET', path: '/api/artifacts/' + artifactId + '/resolve', query: { arch } });
  assert.equal((await resolveArch('amd64')).body.action, 'direct');
  const wrongArch = await resolveArch('arm64');
  assert.equal(wrongArch.status, 400);
  assert.equal(wrongArch.body.directUrl, null);

  // Block artifact -> immediately returns 410
  await api({ method: 'POST', path: '/api/internal/blocks', headers: authHeaders, body: { targetType: 'artifact', targetId: artifactId, reason: 'withdrawn upstream' } });
  const rBlocked = await api({ method: 'GET', path: `/api/artifacts/${artifactId}/resolve` });
  assert.equal(rBlocked.status, 410);
  assert.equal(rBlocked.body.reason, 'withdrawn');
});
