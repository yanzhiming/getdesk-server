/**
 * In-memory repository implementation matching the 13-table PostgreSQL contract.
 * Used for offline development & regression tests (NOT a production DB adapter).
 *
 * Enforces:
 * - 4-level live withdrawal blocks: `track`, `release`, `artifact`, `binding`
 *   applied consistently to listDistros, getDistro, getArtifactMirrors, resolveArtifact.
 * - Full download selection gate:
 *   1. Not blocked at any level
 *   2. No digest conflict on artifact
 *   3. Exact mirror identity match (`matchMirrorCandidate`)
 *   4. Probe result === 'reachable' AND fresh `lastOkAt` AND unexpired `validUntil`
 */
import { randomUUID, createHash } from 'node:crypto';
import { fileId, releaseId as getReleaseId, locationId, selectVersions } from '../core/identity.js';
import { isProbeFresh } from '../core/probe.js';
import { hasDigestConflict } from '../core/checksum.js';
import { matchMirrorCandidate } from '../core/matcher.js';

export class MemoryRepository {
  constructor() {
    this.runs = new Map();
    this.runByKey = new Map();
    this.publications = new Map();
    this.activePubId = null;
    this.epoch = 0;
    this.blocks = [];
    this.distros = new Map();
    this.artifacts = new Map();
  }

  seedSnapshot(snapshot) {
    this.distros.clear();
    this.artifacts.clear();
    for (const d of snapshot.distros ?? []) {
      this.distros.set(d.slug, d);
      for (const rel of d.releases ?? []) {
        const releaseId = rel.id ?? getReleaseId(d.slug,rel.trackCode,rel);
        const officialEntry = (rel.entrypoints ?? [])[0]?.url ?? d.homepage ?? null;
        for (const art of rel.artifacts ?? []) {
          const artId = art.id ?? fileId(d.slug,rel.trackCode,rel,art);
          if (this.artifacts.has(artId)) throw new Error('Duplicate artifact id: '+artId);
          this.artifacts.set(artId, {
            id: artId,
            slug: d.slug,
            trackCode: rel.trackCode,
            releaseId,
            release: { versionKey: rel.versionKey, buildKey: rel.buildKey || 'none' },
            filename: art.filename,
            arch: art.arch,
            sizeBytes: art.sizeBytes ?? null,
            requiredPathSegments: art.requiredPathSegments ?? [],
            officialUrl: officialEntry,
            digests: art.digests ?? [],
            mirrors: (art.locations ?? []).map((loc, idx) => ({
              bindingId: loc.bindingId ?? locationId(artId,loc.url),
              mirrorCode: loc.mirrorCode ?? 'official',
              url: loc.url,
              dir: loc.dir ?? null,
              linkKind: loc.linkKind,
              lastResult: loc.probeStatus ?? 'listed',
              lastOkAt: loc.lastOkAt ?? null,
              validUntil: loc.validUntil ?? null,
              digest: loc.digest ?? null,
              algorithm: loc.algorithm ?? null,
              sizeBytes: loc.sizeBytes ?? null,
            })),
          });
        }
      }
    }
  }

  _filterDistroByBlocks(distro) {
    if (!distro) return null;
    const d = distro;
    const filteredReleases = [];
    for (const rel of distro.releases ?? []) {
      const releaseId = rel.id ?? getReleaseId(d.slug,rel.trackCode,rel);
      if (this.isBlocked('track', `${distro.slug}/${rel.trackCode}`)) continue;
      if (this.isBlocked('release', releaseId)) continue;

      const filteredArtifacts = [];
      for (const art of rel.artifacts ?? []) {
        const artId = art.id ?? fileId(d.slug,rel.trackCode,rel,art);
        if (this.isBlocked('artifact', artId)) continue;

        const filteredLocations = (art.locations ?? []).filter((loc, idx) => {
          const bid = loc.bindingId ?? locationId(artId,loc.url);
          return !this.isBlocked('binding', bid) && !this.isBlocked('binding', loc.url);
        });
        if (!filteredLocations.length) continue;
        filteredArtifacts.push({ ...art, id: artId, locations: filteredLocations });
      }
      filteredReleases.push({ ...rel, id: releaseId, artifacts: filteredArtifacts });
    }
    const tracks = (distro.tracks ?? []).filter(t => !this.isBlocked('track',d.slug+'/'+t.code))
      .map(t => ({...t,releases:filteredReleases.filter(r=>r.trackCode===t.code)}));
    return { ...distro, tracks, releases: filteredReleases, ...selectVersions(d.slug,filteredReleases) };
  }

  listDistros() {
    return [...this.distros.values()].map((raw) => {
      const d = this._filterDistroByBlocks(raw);
      const { releases, tracks, ...rest } = d;
      return {
        ...rest,
        latestVersion: d.latestVersion,
        versionCount: releases?.length ?? 0,
        arches: [...new Set((releases ?? []).flatMap((r) => (r.artifacts ?? []).map((a) => a.arch)))],
      };
    });
  }

  getDistro(slug) {
    const raw = this.distros.get(slug);
    return raw ? this._filterDistroByBlocks(raw) : null;
  }

  createRun({ requestKey, kind = 'collect', expectedParts = 0, schemaVersion = '2.0.0', baseEpoch = null }) {
    if (this.runByKey.has(requestKey)) {
      return { status: 200, run: this.runs.get(this.runByKey.get(requestKey)) };
    }
    const id = randomUUID();
    const run = {
      id,
      requestKey,
      kind,
      expectedParts,
      schemaVersion,
      baseEpoch: baseEpoch ?? this.epoch,
      parts: {},
      state: 'open',
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.runs.set(id, run);
    this.runByKey.set(requestKey, id);
    return { status: 201, run };
  }

  putPart(runId, partKey, { payloadHash, records }) {
    const run = this.runs.get(runId);
    if (!run) return { status: 404, error: 'run_not_found' };
    if (run.state !== 'open') return { status: 409, error: 'run_not_open' };
    const computed = createHash('sha256').update(JSON.stringify(records)).digest('hex');
    if (payloadHash && payloadHash !== computed) return { status: 400, error: 'payload_hash_mismatch' };
    const existing = run.parts[partKey];
    if (existing) {
      if (existing.payloadHash === computed) return { status: 200, part: existing, idempotent: true };
      return { status: 409, error: 'part_content_conflict' };
    }
    run.parts[partKey] = { partKey, payloadHash: computed, records, receivedAt: new Date().toISOString() };
    return { status: 201, part: run.parts[partKey], idempotent: false };
  }

  sealRun(runId) {
    const run = this.runs.get(runId);
    if (!run) return { status: 404, error: 'run_not_found' };
    if (run.state === 'sealed' || run.state === 'published') return { status: 200, run };
    const gotParts = Object.keys(run.parts).length;
    if (run.expectedParts > 0 && gotParts !== run.expectedParts) {
      return { status: 400, error: `incomplete_parts:${gotParts}/${run.expectedParts}` };
    }
    run.state = 'sealed';
    return { status: 200, run };
  }

  publishRun(runId, { manifestUri = null, manifestHash, expectedEpoch }) {
    const run = this.runs.get(runId);
    if (!run) return { status: 404, error: 'run_not_found' };
    if (run.state === 'published') return { status: 200, alreadyPublished: true, run };
    if (run.state !== 'sealed') return { status: 409, error: 'run_not_sealed' };
    if (expectedEpoch !== this.epoch || run.baseEpoch !== this.epoch) {
      return { status: 409, error: 'epoch_conflict', expectedEpoch, currentEpoch: this.epoch };
    }
    this.epoch += 1;
    const pubId = randomUUID();
    const pub = {
      id: pubId,
      runId,
      parentId: this.activePubId,
      epoch: this.epoch,
      manifestUri,
      manifestHash,
      state: 'published',
      isActive: true,
      publishedAt: new Date().toISOString(),
    };
    if (this.activePubId && this.publications.has(this.activePubId)) {
      const prev = this.publications.get(this.activePubId);
      prev.isActive = false;
      prev.state = 'superseded';
    }
    this.publications.set(pubId, pub);
    this.activePubId = pubId;
    run.state = 'published';
    run.finishedAt = pub.publishedAt;
    return { status: 200, publication: pub };
  }

  addBlock({ targetType, targetId, reason, actor }) {
    const block = {
      id: randomUUID(),
      targetType,
      targetId,
      reason,
      actor,
      blockedAt: new Date().toISOString(),
      liftedAt: null,
    };
    this.blocks.push(block);
    return block;
  }

  isBlocked(targetType, targetId) {
    return this.blocks.find((b) => !b.liftedAt && b.targetType === targetType && b.targetId === targetId) ?? null;
  }

  getArtifactMirrors(artifactId) {
    const art = this.artifacts.get(artifactId);
    if (!art) return null;
    if (
      this.isBlocked('artifact', artifactId) ||
      this.isBlocked('release', art.releaseId) ||
      this.isBlocked('track', `${art.slug}/${art.trackCode}`)
    ) {
      return [];
    }
    return art.mirrors.filter((m) => !this.isBlocked('binding', m.bindingId) && !this.isBlocked('binding', m.url));
  }

  resolveArtifact(artifactId, { publicationId = null, bindingId = null, nowMs = Date.now() } = {}) {
    if (publicationId && this.activePubId && publicationId !== this.activePubId) {
      return { status: 409, body: { action: 'unavailable', reason: 'stale_publication', message: '版本已更新，请刷新页面。' } };
    }
    const art = this.artifacts.get(artifactId);
    if (!art) {
      return { status: 404, body: { action: 'unavailable', reason: 'artifact_not_found' } };
    }

    // 1. Live 4-level block check
    const block =
      this.isBlocked('track', `${art.slug}/${art.trackCode}`) ||
      this.isBlocked('release', art.releaseId) ||
      this.isBlocked('artifact', artifactId);
    if (block) {
      return {
        status: 410,
        body: {
          action: 'unavailable',
          reason: 'withdrawn',
          officialUrl: art.officialUrl,
          message: block.reason,
        },
      };
    }

    // 2. Digest conflict quarantine check
    if (hasDigestConflict(art.digests)) {
      return {
        status: 200,
        body: {
          action: 'official_page',
          reason: 'digest_conflict_quarantined',
          artifactId,
          directUrl: null,
          officialUrl: art.officialUrl,
          message: '检测到官方校验摘要冲突，已暂停快捷下载，请前往官方确认。',
        },
      };
    }

    // 3. Identity match + probe status + freshness + validUntil
    const candidates = [];
    for (const m of art.mirrors ?? []) {
      if (bindingId && m.bindingId !== bindingId) continue;
      if (this.isBlocked('binding', m.bindingId) || this.isBlocked('binding', m.url)) continue;
      if (m.linkKind !== 'direct_file' && m.linkKind !== 'compressed_archive') continue;

      const match = matchMirrorCandidate(art, art.release, m, { requiredPathSegments: art.requiredPathSegments });
      if (!match.matched) continue;

      if (m.lastResult !== 'reachable') continue;
      if (!isProbeFresh(m.lastOkAt, { nowMs })) continue;

      if (m.validUntil) {
        const vu = Date.parse(m.validUntil);
        if (Number.isNaN(vu) || vu <= nowMs) continue;
      }
      candidates.push(m);
    }

    if (candidates.length) {
      const picked = candidates[0];
      return {
        status: 200,
        body: {
          action: 'direct',
          arch: art.arch,
          artifactId,
          bindingId: picked.bindingId,
          filename: art.filename,
          directUrl: picked.url,
          mirrorCode: picked.mirrorCode,
          checkedAt: picked.lastOkAt,
          validUntil: picked.validUntil,
          digests: art.digests,
        },
      };
    }

    return {
      status: 200,
      body: {
        action: bindingId ? 'unavailable' : 'official_page',
        reason: bindingId ? 'selected_mirror_unavailable' : 'no_fresh_verified_mirror',
        artifactId,
        directUrl: null,
        officialUrl: art.officialUrl,
        message: bindingId
          ? '所选镜像目前无法确认可用，请重新选源或前往官方入口。'
          : '暂无 24 小时内有效探测且身份匹配的镜像，请前往官方入口下载。',
      },
    };
  }
}
