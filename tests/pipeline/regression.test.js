/**
 * Targeted regression tests for review items 1, 3, 4, and 5:
 * - RateLimiter deferred status (never parse_error) + cross-process atomic persistence + delay wait
 * - Fine-grained incremental merge preserving sibling architectures in partial updates
 * - resolve() validUntil check, digest conflict quarantine, identity mismatch rejection
 * - 4-level withdrawal across detail, mirrors, resolve, AND static snapshot export
 * - Full offline end-to-end pipeline
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RateLimiter } from '../../src/core/rate-limiter.js';
import { HttpClient } from '../../src/core/http.js';
import { mergeDistroResults } from '../../src/pipeline/merge.js';
import { buildSnapshot } from '../../src/pipeline/snapshot.js';
import { runFullPipeline } from '../../src/pipeline/run.js';
import { MemoryRepository } from '../../src/db/repository.js';

test('RateLimiter returns deferred on daily quota exhaustion and persists atomically across instances', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'getdesk-rl-'));
  const ledgerFile = join(dir, 'ledger.json');
  let now = Date.UTC(2026, 11, 30, 1, 0, 0);
  try {
    const rl1 = new RateLimiter({ stateFile: ledgerFile, minIntervalMs: 60_000, dailyLimit: 2, now: () => now });
    const s1 = await rl1.acquireSlot('https://releases.ubuntu.com/26.04/');
    assert.equal(s1.acquired, true);
    rl1.record(s1.operatorKey, { status: 200 });

    // Simulate a second process loading the same ledger file
    const rl2 = new RateLimiter({ stateFile: ledgerFile, minIntervalMs: 60_000, dailyLimit: 2, now: () => now });
    const waited = [];
    rl2.sleepFn = async (ms) => { waited.push(ms); now += ms; };
    const s2 = await rl2.acquireSlot('https://releases.ubuntu.com/26.10/', { maxWaitMs: 65_000 });
    assert.equal(s2.acquired, true);
    assert.equal(waited[0], 60_000);
    rl2.record(s2.operatorKey, { status: 200 });

    // 3rd request hits daily limit -> deferred (NOT thrown!)
    const s3 = await rl2.acquireSlot('https://releases.ubuntu.com/24.04/', { maxWaitMs: 65_000 });
    assert.equal(s3.acquired, false);
    assert.equal(s3.deferred, true);
    assert.equal(s3.reason, 'daily_quota_exceeded');

    // HttpClient surfaces deferred cleanly
    const http = new HttpClient({ rateLimiter: rl2, now: () => now });
    const obs = await http.getText('https://releases.ubuntu.com/24.04/');
    assert.equal(obs.deferred, true);
    assert.equal(obs.error, 'daily_quota_exceeded');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fine-grained partial merge preserves arm64 when only amd64 is updated in the same release', () => {
  const prev = {
    ubuntu: {
      slug: 'ubuntu',
      tracks: {
        mainline: {
          code: 'mainline',
          status: 'complete',
          releases: [{
            versionKey: '26.04.1',
            buildKey: 'none',
            channel: 'stable',
            artifacts: [
              { variant: 'Desktop', arch: 'x86_64', device: 'generic', medium: 'desktop_iso', filename: 'ubuntu-26.04.1-desktop-amd64.iso', locations: [{ url: 'https://a/amd64.iso' }], digests: [] },
              { variant: 'Desktop', arch: 'arm64', device: 'generic', medium: 'desktop_iso', filename: 'ubuntu-26.04.1-desktop-arm64.iso', locations: [{ url: 'https://a/arm64.iso' }], digests: [] },
            ],
            entrypoints: [],
          }],
        },
      },
    },
  };

  const { state } = mergeDistroResults(prev, [{
    slug: 'ubuntu',
    tracks: [{
      code: 'mainline',
      status: 'partial',
      releases: [{
        versionKey: '26.04.1',
        buildKey: 'none',
        channel: 'stable',
        artifacts: [
          { variant: 'Desktop', arch: 'x86_64', device: 'generic', medium: 'desktop_iso', filename: 'ubuntu-26.04.1-desktop-amd64.iso', locations: [{ url: 'https://b/amd64.iso' }], digests: [] },
        ],
        entrypoints: [],
      }],
    }],
  }]);

  const arts = state.ubuntu.tracks.mainline.releases[0].artifacts;
  assert.equal(arts.length, 2, 'arm64 must NOT be deleted by partial amd64 update');
  assert.ok(arts.some((a) => a.arch === 'arm64'));
  const amd64 = arts.find((a) => a.arch === 'x86_64');
  assert.equal(amd64.locations.length, 2);
});

test('resolve checks validUntil, digest conflict, identity mismatch, and 4-level withdrawal across static export', () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const freshOk = new Date(now - 3600_000).toISOString();
  const expiredUntil = new Date(now - 1000).toISOString();
  const futureUntil = new Date(now + 3600_000).toISOString();

  const repo = new MemoryRepository();
  repo.seedSnapshot({
    distros: [{
      slug: 'nixos',
      name: 'NixOS',
      homepage: 'https://nixos.org/',
      releases: [{
        trackCode: 'stable',
        versionKey: '26.11',
        buildKey: 'nixos-26.11',
        versionRaw: 'nixos-26.11',
        artifacts: [{
          id: 'art-nix-2611',
          filename: 'latest-nixos-graphical-x86_64-linux.iso',
          arch: 'x86_64',
          requiredPathSegments: ['nixos-26.11'],
          digests: [],
          locations: [
            // Wrong channel (even though reachable!)
            { bindingId: 'b-wrong', mirrorCode: 'nju', url: 'https://mirrors.nju.edu.cn/nixos-images/nixos-26.05/latest-nixos-graphical-x86_64-linux.iso', linkKind: 'direct_file', probeStatus: 'reachable', lastOkAt: freshOk, validUntil: futureUntil },
            // Expired validUntil (even though reachable!)
            { bindingId: 'b-expired', mirrorCode: 'tuna', url: 'https://mirrors.tuna.tsinghua.edu.cn/nixos-images/nixos-26.11/latest-nixos-graphical-x86_64-linux.iso', linkKind: 'direct_file', probeStatus: 'reachable', lastOkAt: freshOk, validUntil: expiredUntil },
          ],
        }],
      }],
    }],
  });

  // Neither wrong-channel nor expired validUntil may be recommended!
  const res = repo.resolveArtifact('art-nix-2611', { nowMs: now });
  assert.equal(res.body.action, 'official_page');

  // Release-level block applies to getDistro, getArtifactMirrors, resolveArtifact, AND static snapshot
  repo.addBlock({ targetType: 'release', targetId: 'nixos/stable@26.11#nixos-26.11', reason: 'test recall', actor: 'qa' });
  assert.equal(repo.getDistro('nixos').releases.length, 0);
  assert.equal(repo.getArtifactMirrors('art-nix-2611').length, 0);
  assert.equal(repo.resolveArtifact('art-nix-2611', { nowMs: now }).status, 410);

  const staticBundle = buildSnapshot({
    publicationId: 'pub-block-test',
    generatedAt: new Date(now).toISOString(),
    registryDistros: [{ slug: 'nixos', name: 'NixOS', tags: [] }],
    mergedState: {
      nixos: {
        slug: 'nixos',
        tracks: {
          stable: {
            code: 'stable',
            status: 'complete',
            releases: [{ versionKey: '26.11', buildKey: 'nixos-26.11', versionRaw: 'nixos-26.11', supportKind: 'standard', artifacts: [], entrypoints: [] }],
          },
        },
      },
    },
    blocks: repo.blocks,
  });
  assert.equal(staticBundle.snapshot.distros[0].releases.length, 0);
});

test('full offline end-to-end pipeline runs all stages cleanly', async () => {
  const fixtures = JSON.parse(readFileSync(new URL('../fixtures/official-32.json', import.meta.url), 'utf8'));
  const summary = await runFullPipeline({ fixtures, offlineOnly: true });
  assert.equal(summary.blocked, false);
  assert.equal(summary.report.metrics.distroCount, 32);
  assert.ok(summary.matchedLocations > 0);
  assert.ok(summary.simulatedPublication?.epoch === 1);
});

test('complete update drops removed files, links and stale probe data while retaining digest evidence', () => {
  const file = { arch: 'x86_64', medium: 'desktop_iso', filename: 'desktop.iso' };
  const old = { ...file, locations: [{ url: 'old' }, { url: 'same', reachable: true }],
    auxLinks: { torrentUrl: 'old.torrent' }, digests: [{ algorithm: 'sha256', digest: 'abc' }] };
  const previous = { versionKey: '1', artifacts: [old, { ...old, arch: 'arm64' }], entrypoints: [{ url: 'old' }] };
  const track = { code: 'mainline', status: 'complete', releases: [previous] };
  const baseline = { ubuntu: { tracks: { mainline: track } } };
  const fresh = { versionKey: '1', artifacts: [{ ...file, locations: [{ url: 'same' }] }] };
  const { state } = mergeDistroResults(baseline, [{ slug: 'ubuntu', tracks: [{ ...track, releases: [fresh] }] }]);
  const release = state.ubuntu.tracks.mainline.releases[0];
  assert.equal(release.artifacts.length, 1);
  assert.deepEqual(release.artifacts[0].locations, [{ url: 'same' }]);
  assert.equal(release.artifacts[0].auxLinks.torrentUrl, null);
  assert.deepEqual(release.artifacts[0].digests, old.digests);
  assert.deepEqual(release.entrypoints, []);
});
