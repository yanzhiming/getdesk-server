import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runFullPipeline } from '../../src/pipeline/run.js';
import {
  createMakersClient,
  getMakersConfig,
  checkMakersHealth,
  maskSecret,
  MakersConfigError,
} from '../../src/db/makers.js';
import { MakersRepository } from '../../src/db/makers-repository.js';
import { onRequest as healthFunction } from '../../cloud-functions/api/health.js';
import { onRequest as apiFunction } from '../../cloud-functions/api/[[default]].js';
import { buildSeedPlan } from '../../scripts/seed-makers.js';
import { buildSealedRunPayload } from '../../scripts/publish-makers.js';

const ENV = {
  GETDESK_TOP_URL: 'https://makers.example.test',
  GETDESK_TOP_PUBLISHABLE_KEY: 'pk_test_public',
  GETDESK_TOP_SECRET_KEY: 'sk_test_secret_value',
};

const FIXED_NOW = Date.now();

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Route SDK Data API requests by table name and record request URLs. */
function installMockFetch(routes) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    const table = url.pathname.replace(/^\/rest\/v1\//, '');
    if (table.startsWith('rpc/')) {
      const fn = table.slice(4);
      const handler = routes.rpc?.[fn];
      if (handler) return handler({ url, init });
      return jsonResponse({ message: `function ${fn} not found`, code: 'PGRST202' }, 404);
    }
    const handler = routes[table];
    if (!handler) return jsonResponse({ message: `relation public.${table} does not exist`, code: '42P01' }, 404);
    return handler({ url, init });
  };
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

function buildFixture() {
  const fixtures = JSON.parse(readFileSync(new URL('../fixtures/official-32.json', import.meta.url), 'utf8'));
  const registry = JSON.parse(readFileSync(new URL('../../src/registry/distros.json', import.meta.url), 'utf8'));
  const mirrorsConfig = JSON.parse(readFileSync(new URL('../../src/registry/mirrors.json', import.meta.url), 'utf8'));
  return runFullPipeline({ fixtures, offlineOnly: true, publicationId: 'pub-makers-test' }).then((summary) => {
    assert.equal(summary.blocked, false);
    const snapshot = summary.bundle.snapshot;
    const publication = {
      id: '11111111-1111-4111-8111-111111111111',
      epoch: 7,
      state: 'published',
      manifest_hash: summary.manifest.manifestHash,
      published_at: '2026-12-30T00:00:00.000Z',
      is_active: true,
    };
    const items = snapshot.distros.flatMap((d) =>
      d.tracks.map((track) => ({ distro_slug: d.slug, payload: { ...track, slug: d.slug } }))
    );
    const distroRows = registry.map((d) => ({
      slug: d.slug,
      name: d.name,
      homepage: d.homepage ?? null,
      enabled: true,
      editorial: {
        rating: d.rating ?? null,
        ratingNote: d.ratingNote ?? null,
        country: d.country ?? null,
        description: d.description ?? null,
        releaseModel: d.releaseModel ?? null,
        rolling: !!d.rolling,
        tags: d.tags ?? [],
        logo: d.logo ?? null,
        specs: d.editorial?.specs ?? null,
      },
    }));

    // Pick a real artifact/location whose URL passes strict identity matching.
    let picked = null;
    for (const d of snapshot.distros) {
      for (const track of d.tracks) {
        for (const rel of track.releases) {
          for (const art of rel.artifacts) {
            const loc = art.locations.find((l) => l.linkKind === 'direct_file');
            if (loc && !picked) picked = { distro: d, track, rel, art, loc };
          }
        }
      }
      if (picked) break;
    }
    assert.ok(picked, 'fixture must contain a direct_file location');
    const healthRows = [
      {
        url: picked.loc.url,
        normalized_url: picked.loc.url,
        last_result: 'reachable',
        last_ok_at: new Date(FIXED_NOW - 60 * 60 * 1000).toISOString(),
        valid_until: null,
        last_checked_at: new Date(FIXED_NOW - 60 * 60 * 1000).toISOString(),
        identity_state: 'exact',
      },
    ];
    return { snapshot, publication, items, distroRows, picked, healthRows, registry, mirrorsConfig, summary };
  });
}

function apiRoutes({ publication, items, distroRows, blocks = [], healthRows = [] }) {
  return {
    publications: () => jsonResponse([publication]),
    publication_items: () => jsonResponse(items),
    distros: () => jsonResponse(distroRows),
    blocks: () => jsonResponse(blocks),
    artifact_mirrors: () => jsonResponse(healthRows),
  };
}

test('Makers config validates required env vars and masks keys', () => {
  const missing = getMakersConfig({}, { prefix: 'GETDESK_TOP' });
  assert.equal(missing.configured, false);
  assert.deepEqual(missing.missing, ['GETDESK_TOP_URL', 'GETDESK_TOP_SECRET_KEY']);
  assert.throws(() => createMakersClient({}, { prefix: 'GETDESK_TOP' }), MakersConfigError);

  const ok = getMakersConfig(ENV, { prefix: 'GETDESK_TOP' });
  assert.equal(ok.configured, true);
  assert.equal(ok.url, ENV.GETDESK_TOP_URL);
  assert.equal(maskSecret(ENV.GETDESK_TOP_SECRET_KEY), 'sk_***ue');
  assert.equal(maskSecret('short'), '***');
});

test('Makers health check is read-only and classifies config, missing table and success', async () => {
  const missing = await checkMakersHealth({ env: {} });
  assert.equal(missing.status, 503);
  assert.equal(missing.body.ok, false);
  assert.equal(missing.body.database.configured, false);

  const missingTable = installMockFetch({
    publications: () => jsonResponse({ message: 'relation "public.publications" does not exist', code: '42P01' }, 404),
  });
  try {
    const res = await checkMakersHealth({ env: ENV });
    assert.equal(res.status, 503);
    assert.equal(res.body.database.reachable, true);
    assert.equal(res.body.database.publicationsTable, false);
    assert.equal(res.body.database.error.code, '42P01');
    assert.equal(missingTable.calls[0].url.pathname, '/rest/v1/publications');
    assert.equal(missingTable.calls[0].headers.apikey, ENV.GETDESK_TOP_SECRET_KEY);
    assert.equal(missingTable.calls[0].headers.Authorization, `Bearer ${ENV.GETDESK_TOP_SECRET_KEY}`);
  } finally {
    missingTable.restore();
  }

  const success = installMockFetch({
    publications: () =>
      jsonResponse([
        {
          id: 'p1',
          epoch: 1,
          state: 'published',
          is_active: true,
          published_at: '2026-12-30T00:00:00.000Z',
        },
      ]),
  });
  try {
    const res = await checkMakersHealth({ env: ENV });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.database.publicationsTable, true);
    assert.equal(res.body.database.activePublication.id, 'p1');
    assert.ok(!JSON.stringify(res.body).includes(ENV.GETDESK_TOP_SECRET_KEY));
  } finally {
    success.restore();
  }
});

test('Makers health cloud function handles methods, CORS and configuration errors', async () => {
  const mock = installMockFetch({
    publications: () => jsonResponse([{ id: 'p1', epoch: 1, state: 'published', is_active: true, published_at: null }]),
  });
  try {
    const ok = await healthFunction({ request: new Request('https://app.test/api/health'), env: ENV });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), '*');
    const body = await ok.json();
    assert.equal(body.ok, true);

    const post = await healthFunction({ request: new Request('https://app.test/api/health', { method: 'POST' }), env: ENV });
    assert.equal(post.status, 405);

    const options = await healthFunction({ request: new Request('https://app.test/api/health', { method: 'OPTIONS' }), env: ENV });
    assert.equal(options.status, 204);
  } finally {
    mock.restore();
  }

  const noEnv = await healthFunction({ request: new Request('https://app.test/api/health'), env: {} });
  assert.equal(noEnv.status, 503);
  const body = await noEnv.json();
  assert.equal(body.database.configured, false);
});

test('MakersRepository reads active publication, overlays health, applies blocks and resolves safely', async () => {
  const fixture = await buildFixture();
  const { publication, items, distroRows, picked, healthRows } = fixture;
  const artifactId = picked.art.id;
  const trackKey = `${picked.distro.slug}/${picked.track.code}`;

  // 1. Direct resolution only when a fresh reachable health row exists.
  let mock = installMockFetch(apiRoutes({ publication, items, distroRows, healthRows }));
  try {
    const db = createMakersClient(ENV);
    const repo = new MakersRepository({ db, now: () => FIXED_NOW });
    const distros = await repo.listDistros();
    assert.equal(distros.length, 32);
    const ubuntu = distros.find((d) => d.slug === 'ubuntu');
    assert.ok(ubuntu);
    assert.ok(ubuntu.latestVersion);
    assert.equal(ubuntu.tracks, undefined);

    const detail = await repo.getDistro('ubuntu');
    assert.ok(detail.tracks.length > 0);
    assert.ok(detail.releases.length > 0);

    const mirrors = await repo.getArtifactMirrors(artifactId);
    assert.ok(Array.isArray(mirrors));
    const mirror = mirrors.find((m) => m.url === picked.loc.url);
    assert.equal(mirror.lastResult, 'reachable');
    assert.ok(mirror.lastOkAt);

    const view = await repo.getArtifactView(artifactId);
    assert.ok(view);
    assert.equal(view.artifact.id, artifactId);
    assert.ok(view.mirrors.some((m) => m.url === picked.loc.url));
    assert.equal(view.meta.publicationId, publication.id);

    const snap = await repo.getSnapshot();
    assert.equal(snap.distros.length, 32);
    assert.equal(snap.meta.distroCount, 32);
    assert.equal(snap.meta.manifestHash, publication.manifest_hash);

    const resolved = await repo.resolveArtifact(artifactId);
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.action, 'direct');
    assert.equal(resolved.body.directUrl, picked.loc.url);
    assert.equal(resolved.body.artifactId, artifactId);
    assert.equal(resolved.body.meta.publicationId, publication.id);
    assert.equal(resolved.body.mirror.url, picked.loc.url);

    const stale = await repo.resolveArtifact(artifactId, { publicationId: 'another-publication' });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.reason, 'stale_publication');

    const missing = await repo.resolveArtifact('does-not-exist');
    assert.equal(missing.status, 404);
  } finally {
    mock.restore();
  }

  // 2. No health row -> never fabricate a direct link.
  mock = installMockFetch(apiRoutes({ publication, items, distroRows, healthRows: [] }));
  try {
    const repo = new MakersRepository({ db: createMakersClient(ENV), now: () => FIXED_NOW });
    const resolved = await repo.resolveArtifact(artifactId);
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.action, 'official_page');
    assert.equal(resolved.body.reason, 'no_fresh_verified_mirror');
    assert.equal(resolved.body.directUrl, null);
  } finally {
    mock.restore();
  }

  // 3. Track-level live block -> 410, and track disappears from lists.
  const trackBlock = {
    id: 'block-track',
    reason: 'withdrawn upstream',
    track: { code: picked.track.code, distro: { slug: picked.distro.slug } },
  };
  mock = installMockFetch(apiRoutes({ publication, items, distroRows, blocks: [trackBlock], healthRows }));
  try {
    const repo = new MakersRepository({ db: createMakersClient(ENV), now: () => FIXED_NOW });
    const resolved = await repo.resolveArtifact(artifactId);
    assert.equal(resolved.status, 410);
    assert.equal(resolved.body.reason, 'withdrawn');
    const detail = await repo.getDistro(picked.distro.slug);
    assert.ok(!detail.tracks.some((t) => t.code === picked.track.code));
    assert.equal(detail.releases.some((r) => r.trackCode === picked.track.code), false);
  } finally {
    mock.restore();
  }

  // 4. Artifact-level live block maps via normalized FK metadata.
  const artifactBlock = {
    id: 'block-artifact',
    reason: 'bad artifact',
    artifact: {
      filename: picked.art.filename,
      arch: picked.art.arch,
      device: picked.art.device ?? 'generic',
      medium: picked.art.medium,
      revision: picked.art.revision ?? 1,
      release: {
        version_key: picked.rel.versionKey,
        build_key: picked.rel.buildKey ?? 'none',
        channel: picked.rel.channel ?? 'stable',
        track: { code: picked.track.code, distro: { slug: picked.distro.slug } },
      },
    },
  };
  mock = installMockFetch(apiRoutes({ publication, items, distroRows, blocks: [artifactBlock], healthRows }));
  try {
    const repo = new MakersRepository({ db: createMakersClient(ENV), now: () => FIXED_NOW });
    const resolved = await repo.resolveArtifact(artifactId);
    assert.equal(resolved.status, 410);
    assert.equal(resolved.body.message, 'bad artifact');
  } finally {
    mock.restore();
  }

  // 5. Binding-level block hides the mirror and falls back to official page.
  const bindingBlock = {
    id: 'block-binding',
    reason: 'mirror broken',
    binding: {
      url: picked.loc.url,
      artifact: artifactBlock.artifact,
    },
  };
  mock = installMockFetch(apiRoutes({ publication, items, distroRows, blocks: [bindingBlock], healthRows }));
  try {
    const repo = new MakersRepository({ db: createMakersClient(ENV), now: () => FIXED_NOW });
    const mirrors = await repo.getArtifactMirrors(artifactId);
    assert.equal(mirrors.some((m) => m.url === picked.loc.url), false);
    const resolved = await repo.resolveArtifact(artifactId);
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.action, 'official_page');
  } finally {
    mock.restore();
  }

  // 6. Disabled distro is not exposed even if publication_items still contains it.
  const disabledRows = distroRows.filter((d) => d.slug !== picked.distro.slug);
  mock = installMockFetch(apiRoutes({ publication, items, distroRows: disabledRows, healthRows }));
  try {
    const repo = new MakersRepository({ db: createMakersClient(ENV), now: () => FIXED_NOW });
    assert.equal(await repo.getDistro(picked.distro.slug), null);
  } finally {
    mock.restore();
  }

  // 7. No active publication -> empty list and 404 resolution.
  mock = installMockFetch(apiRoutes({ publication: null, items: [], distroRows, healthRows: [] }));
  try {
    const repo = new MakersRepository({ db: createMakersClient(ENV), now: () => FIXED_NOW });
    assert.deepEqual(await repo.listDistros(), []);
    assert.equal((await repo.resolveArtifact(artifactId)).status, 404);
  } finally {
    mock.restore();
  }

  assert.ok(trackKey.length > 0);
});

test('Cloud Function catch-all serves public API and protects internal write routes', async () => {
  const fixture = await buildFixture();
  const { publication, items, distroRows, picked, healthRows } = fixture;
  const artifactId = picked.art.id;
  const alternate = new URL(picked.loc.url);
  alternate.hostname = 'alternate-mirror.example.test';
  const alternateUrl = alternate.href;
  picked.art.locations.push({ ...picked.loc, url: alternateUrl, bindingId: 'alternate-binding' });
  healthRows.push({ ...healthRows[0], url: alternateUrl, normalized_url: alternateUrl });

  const mock = installMockFetch(apiRoutes({ publication, items, distroRows, healthRows }));
  try {
    const list = await apiFunction({ request: new Request('https://app.test/api/distros'), env: ENV });
    assert.equal(list.status, 200);
    assert.equal(list.headers.get('Cache-Control'), 'no-store');
    assert.equal(list.headers.get('Access-Control-Allow-Origin'), '*');
    const listBody = await list.json();
    assert.equal(listBody.length, 32);

    const detail = await apiFunction({ request: new Request('https://app.test/api/distros/ubuntu'), env: ENV });
    assert.equal(detail.status, 200);
    const detailBody = await detail.json();
    assert.equal(detailBody.slug, 'ubuntu');

    const resolve = await apiFunction({
      request: new Request(`https://app.test/api/artifacts/${artifactId}/resolve?publication=${publication.id}`),
      env: ENV,
    });
    assert.equal(resolve.status, 200);
    const resolveBody = await resolve.json();
    assert.equal(resolveBody.action, 'direct');
    assert.equal(resolveBody.directUrl, picked.loc.url);

    const selected = await apiFunction({
      request: new Request(`https://app.test/api/artifacts/${artifactId}/resolve?publication=${publication.id}&binding=alternate-binding`),
      env: ENV,
    });
    assert.equal(selected.status, 200);
    const selectedBody = await selected.json();
    assert.equal(selectedBody.directUrl, alternateUrl);
    assert.equal(selectedBody.bindingId, 'alternate-binding');

    const invalidSelection = await apiFunction({
      request: new Request(`https://app.test/api/artifacts/${artifactId}/resolve?binding=unknown-binding`),
      env: ENV,
    });
    const invalidBody = await invalidSelection.json();
    assert.equal(invalidBody.action, 'unavailable');
    assert.equal(invalidBody.reason, 'selected_mirror_unavailable');
    assert.equal(invalidBody.directUrl, null);

    const unauthorized = await apiFunction({
      request: new Request('https://app.test/api/internal/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestKey: 'r1' }),
      }),
      env: { ...ENV, GETDESK_INTERNAL_TOKEN: 'internal-secret' },
    });
    assert.equal(unauthorized.status, 401);

    const notImplemented = await apiFunction({
      request: new Request('https://app.test/api/internal/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer internal-secret' },
        body: JSON.stringify({ requestKey: 'r1' }),
      }),
      env: { ...ENV, GETDESK_INTERNAL_TOKEN: 'internal-secret' },
    });
    assert.equal(notImplemented.status, 501);
    assert.deepEqual(await notImplemented.json(), { error: 'not_implemented' });

    const options = await apiFunction({ request: new Request('https://app.test/api/distros', { method: 'OPTIONS' }), env: ENV });
    assert.equal(options.status, 204);
  } finally {
    mock.restore();
  }

  const originalError = console.error;
  console.error = () => {};
  let noEnv;
  try {
    noEnv = await apiFunction({ request: new Request('https://app.test/api/distros'), env: {} });
  } finally {
    console.error = originalError;
  }
  assert.equal(noEnv.status, 503);
  assert.deepEqual(await noEnv.json(), { error: 'database_not_configured' });
});

test('Seed plan and sealed publication payload are derived from registry and snapshot', async () => {
  const fixture = await buildFixture();
  const plan = buildSeedPlan({
    registry: fixture.registry,
    mirrorsConfig: fixture.mirrorsConfig,
    snapshot: fixture.snapshot,
    existing: null,
  });
  assert.equal(plan.distros.insert.length, 32);
  assert.equal(plan.tracks.insert.length, fixture.items.length);
  assert.equal(plan.mirrors.insert.length, fixture.mirrorsConfig.mirrors.length);
  assert.equal(plan.tracks.insert[0].model.length > 0, true);

  const payload = buildSealedRunPayload(fixture.snapshot, {
    baseEpoch: 7,
    parentPublicationId: fixture.publication.id,
    publicationId: 'pub-next',
  });
  assert.equal(payload.requestKey, 'pub-next');
  assert.equal(payload.row.parent_publication_id, fixture.publication.id);
  assert.equal(payload.row.base_epoch, 7);
  assert.equal(payload.row.state, 'sealed');
  assert.equal(payload.row.expected_parts, Object.keys(payload.parts).length);
  assert.equal(payload.row.report.blocked, false);
  assert.equal(payload.row.report.manifestHash, payload.hash);
  assert.equal(payload.hash.length, 64);
});
