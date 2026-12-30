/**
 * Read-only Makers PostgreSQL data access layer.
 *
 * Reads the active publication pointer, published track payloads, editorial
 * distro metadata, live withdrawal blocks and current mirror health through the
 * HTTPS Data API. The in-memory MemoryRepository remains the reference
 * implementation for offline tests and simulated publishing.
 *
 * Read path:
 *   publications (is_active) -> publication_items -> distros / blocks / artifact_mirrors
 *
 * Live overlays are always fetched fresh; no health or block state is cached.
 */
import { fileId, releaseId as getReleaseId, locationId, selectVersions } from '../core/identity.js';
import { isProbeFresh } from '../core/probe.js';
import { hasDigestConflict } from '../core/checksum.js';
import { matchMirrorCandidate } from '../core/matcher.js';
import { unwrapResult } from './makers.js';

function normalizeUrlKey(value) {
  if (!value) return null;
  try {
    const u = new URL(value);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    return u.toString();
  } catch {
    return String(value);
  }
}

function buildBlockIndex(rows) {
  const index = {
    track: new Map(),
    release: new Map(),
    artifact: new Map(),
    bindingId: new Map(),
    bindingUrl: new Map(),
  };

  const artifactIdFromRow = (art) => {
    const rel = art?.release;
    const slug = rel?.track?.distro?.slug;
    const code = rel?.track?.code;
    if (!slug || !code) return null;
    return fileId(
      slug,
      code,
      { versionKey: rel.version_key, buildKey: rel.build_key, channel: rel.channel },
      {
        arch: art.arch,
        device: art.device,
        medium: art.medium,
        filename: art.filename,
        revision: art.revision,
      }
    );
  };

  for (const row of rows ?? []) {
    const reason = row?.reason ?? 'withdrawn';

    const track = row?.track;
    if (track?.code && track?.distro?.slug) {
      index.track.set(`${track.distro.slug}/${track.code}`, reason);
    }

    const release = row?.release;
    if (release?.track?.code && release?.track?.distro?.slug) {
      const id = getReleaseId(release.track.distro.slug, release.track.code, {
        versionKey: release.version_key,
        buildKey: release.build_key,
        channel: release.channel,
      });
      index.release.set(id, reason);
    }

    const artifact = row?.artifact;
    if (artifact) {
      const artId = artifactIdFromRow(artifact);
      if (artId) index.artifact.set(artId, reason);
    }

    const binding = row?.binding;
    if (binding?.url) {
      index.bindingUrl.set(binding.url, reason);
      const normalized = normalizeUrlKey(binding.url);
      if (normalized) index.bindingUrl.set(normalized, reason);
      const artId = artifactIdFromRow(binding.artifact);
      if (artId) index.bindingId.set(locationId(artId, binding.url), reason);
    }
  }

  return index;
}

function indexMirrorHealth(rows) {
  const byUrl = new Map();
  for (const row of rows ?? []) {
    if (row?.url) byUrl.set(row.url, row);
    if (row?.normalized_url) {
      byUrl.set(row.normalized_url, row);
      const normalized = normalizeUrlKey(row.normalized_url);
      if (normalized && !byUrl.has(normalized)) byUrl.set(normalized, row);
    }
    const normalized = normalizeUrlKey(row?.url);
    if (normalized && !byUrl.has(normalized)) byUrl.set(normalized, row);
  }
  return byUrl;
}

function normalizeLocation(loc, artId, healthByUrl) {
  const bindingId = loc.bindingId ?? locationId(artId, loc.url);
  const health = healthByUrl.get(loc.url) ?? healthByUrl.get(normalizeUrlKey(loc.url)) ?? null;
  return {
    ...loc,
    bindingId,
    lastResult: health?.last_result ?? loc.lastResult ?? loc.probeStatus ?? 'listed',
    lastOkAt: health?.last_ok_at ?? loc.lastOkAt ?? null,
    validUntil: health?.valid_until ?? loc.validUntil ?? null,
    lastCheckedAt: health?.last_checked_at ?? loc.lastCheckedAt ?? null,
  };
}

function metaOf(publication, distroCount) {
  return {
    schemaVersion: '2.0.0',
    publicationId: publication?.id ?? null,
    generatedAt: publication?.published_at ?? null,
    distroCount,
    manifestHash: publication?.manifest_hash ?? undefined,
  };
}

function entrypointInfo(release, art) {
  const entry = (release?.entrypoints ?? [])[0] ?? null;
  return {
    officialUrl: art?.officialUrl ?? entry?.url ?? null,
    entryKind: entry?.kind ?? undefined,
    requiresLogin: Boolean(entry?.requiresLogin),
  };
}

function normalizeState({ publication, items, distros, blocks, mirrorHealth, nowMs }) {
  const blockIndex = buildBlockIndex(blocks);
  const healthByUrl = indexMirrorHealth(mirrorHealth);
  const metaBySlug = new Map((distros ?? []).map((d) => [d.slug, d]));
  const grouped = new Map();

  for (const item of items ?? []) {
    const slug = item?.distro_slug;
    if (!slug || !item.payload) continue;
    if (!grouped.has(slug)) grouped.set(slug, []);
    grouped.get(slug).push(item.payload);
  }

  const distroList = [];
  for (const [slug, payloads] of grouped) {
    const metaRow = metaBySlug.get(slug);
    // distros query already filters enabled=true. Publication items without an
    // enabled distro row must not be exposed.
    if (!metaRow) continue;
    const ed = metaRow?.editorial ?? {};
    const tracks = [];
    const allReleases = [];

    for (const payload of payloads) {
      const trackCode = payload.code;
      const releases = (payload.releases ?? []).map((rel) => {
        const relId = rel.id ?? getReleaseId(slug, trackCode, rel);
        const artifacts = (rel.artifacts ?? []).map((art) => {
          const artId = art.id ?? fileId(slug, trackCode, rel, art);
          const locations = (art.locations ?? []).map((loc) => normalizeLocation(loc, artId, healthByUrl));
          return {
            ...art,
            id: artId,
            release: { versionKey: rel.versionKey, buildKey: rel.buildKey || 'none' },
            officialUrl: (rel.entrypoints ?? [])[0]?.url ?? metaRow?.homepage ?? null,
            locations,
          };
        });
        return { ...rel, id: relId, trackCode, trackLabel: payload.label, artifacts };
      });
      const track = { ...payload, slug, code: trackCode, releases };
      tracks.push(track);
      for (const rel of releases) {
        allReleases.push({ trackCode, trackLabel: payload.label, ...rel });
      }
    }

    distroList.push({
      slug,
      name: metaRow?.name ?? ed.name ?? slug,
      homepage: metaRow?.homepage ?? null,
      description: ed.description ?? null,
      releaseModel: ed.releaseModel ?? null,
      rolling: ed.rolling ?? false,
      tags: ed.tags ?? [],
      logo: ed.logo ?? null,
      rating: ed.rating ?? null,
      ratingNote: ed.ratingNote ?? null,
      country: ed.country ?? null,
      specs: ed.specs ?? null,
      tracks,
      releases: allReleases,
    });
  }

  const artifactIndex = new Map();
  for (const distro of distroList) {
    for (const track of distro.tracks) {
      for (const rel of track.releases) {
        for (const art of rel.artifacts) {
          artifactIndex.set(art.id, { art, release: rel, track, distro });
        }
      }
    }
  }

  return {
    publication: publication ?? null,
    blockIndex,
    distros: distroList,
    bySlug: new Map(distroList.map((d) => [d.slug, d])),
    artifactIndex,
    nowMs,
  };
}

function toMirror(loc) {
  return {
    bindingId: loc.bindingId,
    mirrorCode: loc.mirrorCode ?? 'official',
    url: loc.url,
    dir: loc.dir ?? null,
    linkKind: loc.linkKind,
    lastResult: loc.lastResult ?? 'listed',
    lastOkAt: loc.lastOkAt ?? null,
    validUntil: loc.validUntil ?? null,
    digest: loc.digest ?? null,
    algorithm: loc.algorithm ?? null,
    sizeBytes: loc.sizeBytes ?? null,
  };
}

export class MakersDataStore {
  constructor(db) {
    this.db = db;
  }

  async activePublication() {
    const result = await this.db
      .from('publications')
      .select('id, epoch, state, manifest_hash, published_at, is_active')
      .eq('is_active', true)
      .maybeSingle();
    return unwrapResult('publications', result);
  }

  async publicationItems(publicationId) {
    const result = await this.db
      .from('publication_items')
      .select('distro_slug, payload')
      .eq('publication_id', publicationId);
    return unwrapResult('publication_items', result) ?? [];
  }

  async distros() {
    const result = await this.db
      .from('distros')
      .select('slug, name, homepage, editorial, enabled')
      .eq('enabled', true);
    return unwrapResult('distros', result) ?? [];
  }

  async liveBlocks() {
    const result = await this.db
      .from('blocks')
      .select(
        'id, reason, blocked_at, track_id, release_id, artifact_id, binding_id, ' +
          'track:tracks(code, distro:distros(slug)), ' +
          'release:releases(version_key, build_key, channel, track:tracks(code, distro:distros(slug))), ' +
          'artifact:artifacts(filename, arch, device, medium, revision, release:releases(version_key, build_key, channel, track:tracks(code, distro:distros(slug)))), ' +
          'binding:artifact_mirrors(url, artifact:artifacts(filename, arch, device, medium, revision, release:releases(version_key, build_key, channel, track:tracks(code, distro:distros(slug)))))'
      )
      .is('lifted_at', null);
    return unwrapResult('blocks', result) ?? [];
  }

  async mirrorHealth() {
    const pageSize = 1000;
    const all = [];
    for (let offset = 0; offset < 100000; offset += pageSize) {
      const result = await this.db
        .from('artifact_mirrors')
        .select('url, normalized_url, last_result, last_ok_at, valid_until, last_checked_at, identity_state')
        .is('retired_at', null)
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1);
      const rows = unwrapResult('artifact_mirrors', result) ?? [];
      all.push(...rows);
      if (rows.length < pageSize) break;
    }
    return all;
  }
}

export class MakersRepository {
  /** @param {{ db?: ReturnType<typeof import('./makers.js').createMakersClient> | null, store?: MakersDataStore | null, now?: () => number }} [options] */
  constructor({ db = null, store = null, now = () => Date.now() } = {}) {
    if (!store && !db) throw new Error('MakersRepository requires a Makers client (db) or a store');
    this.store = store ?? new MakersDataStore(db);
    this.now = now;
  }

  async _loadState() {
    const nowMs = this.now();
    const publication = await this.store.activePublication();
    if (!publication) {
      return normalizeState({ publication: null, items: [], distros: [], blocks: [], mirrorHealth: [], nowMs });
    }
    const [items, distros, blocks, mirrorHealth] = await Promise.all([
      this.store.publicationItems(publication.id),
      this.store.distros(),
      this.store.liveBlocks(),
      this.store.mirrorHealth(),
    ]);
    return normalizeState({ publication, items, distros, blocks, mirrorHealth, nowMs });
  }

  _isTrackBlocked(state, slug, code) {
    return state.blockIndex.track.get(`${slug}/${code}`) ?? null;
  }

  _isReleaseBlocked(state, releaseId) {
    return state.blockIndex.release.get(releaseId) ?? null;
  }

  _isArtifactBlocked(state, artifactId) {
    return state.blockIndex.artifact.get(artifactId) ?? null;
  }

  _isBindingBlocked(state, loc) {
    return (
      state.blockIndex.bindingId.get(loc.bindingId) ??
      state.blockIndex.bindingUrl.get(loc.url) ??
      state.blockIndex.bindingUrl.get(normalizeUrlKey(loc.url)) ??
      null
    );
  }

  _filterDistroByBlocks(state, distro) {
    if (!distro) return null;
    const filteredReleases = [];
    for (const track of distro.tracks) {
      if (this._isTrackBlocked(state, distro.slug, track.code)) continue;
      for (const rel of track.releases) {
        if (this._isReleaseBlocked(state, rel.id)) continue;

        const filteredArtifacts = [];
        for (const art of rel.artifacts) {
          if (this._isArtifactBlocked(state, art.id)) continue;
          const locations = art.locations.filter((loc) => !this._isBindingBlocked(state, loc));
          if (!locations.length) continue;
          filteredArtifacts.push({ ...art, locations });
        }
        filteredReleases.push({
          ...rel,
          trackCode: track.code,
          trackLabel: track.label,
          artifacts: filteredArtifacts,
        });
      }
    }

    const tracks = distro.tracks
      .filter((t) => !this._isTrackBlocked(state, distro.slug, t.code))
      .map((t) => ({
        ...t,
        releases: filteredReleases.filter((r) => r.trackCode === t.code),
      }));

    return {
      ...distro,
      tracks,
      releases: filteredReleases,
      ...selectVersions(distro.slug, filteredReleases, state.nowMs),
    };
  }

  async listDistros() {
    const state = await this._loadState();
    return state.distros.map((raw) => {
      const d = this._filterDistroByBlocks(state, raw);
      const { releases, tracks, ...rest } = d;
      return {
        ...rest,
        latestVersion: d.latestVersion ?? null,
        versionCount: releases?.length ?? 0,
        arches: [...new Set((releases ?? []).flatMap((r) => (r.artifacts ?? []).map((a) => a.arch)))],
      };
    });
  }

  /** Full filtered publication view: metadata + all visible distros. */
  async getSnapshot() {
    const state = await this._loadState();
    const distros = state.distros
      .map((raw) => this._filterDistroByBlocks(state, raw))
      .filter(Boolean);
    return {
      meta: metaOf(state.publication, distros.length),
      distros,
    };
  }

  /**
   * Artifact metadata plus its visible mirrors. Blocked artifacts still return
   * metadata with an empty mirror list so callers can distinguish 404 vs hidden.
   */
  async getArtifactView(artifactId) {
    const state = await this._loadState();
    const entry = state.artifactIndex.get(artifactId);
    if (!entry) return null;
    const blockedReason =
      this._isTrackBlocked(state, entry.distro.slug, entry.track.code) ||
      this._isReleaseBlocked(state, entry.release.id) ||
      this._isArtifactBlocked(state, artifactId) ||
      null;
    const mirrors = blockedReason
      ? []
      : entry.art.locations.filter((loc) => !this._isBindingBlocked(state, loc)).map(toMirror);
    return {
      meta: metaOf(state.publication, state.distros.length),
      artifact: entry.art,
      release: entry.release,
      track: entry.track,
      distro: entry.distro,
      mirrors,
      blockedReason,
    };
  }

  async getDistro(slug) {
    const state = await this._loadState();
    const raw = state.bySlug.get(slug);
    return raw ? this._filterDistroByBlocks(state, raw) : null;
  }

  async getArtifactMirrors(artifactId) {
    const state = await this._loadState();
    const entry = state.artifactIndex.get(artifactId);
    if (!entry) return null;
    if (
      this._isArtifactBlocked(state, artifactId) ||
      this._isReleaseBlocked(state, entry.release.id) ||
      this._isTrackBlocked(state, entry.distro.slug, entry.track.code)
    ) {
      return [];
    }
    return entry.art.locations.filter((loc) => !this._isBindingBlocked(state, loc)).map(toMirror);
  }

  /**
   * @param {string} artifactId
   * @param {{ publicationId?: string | null, bindingId?: string | null, nowMs?: number | null }} [options]
   */
  async resolveArtifact(artifactId, { publicationId = null, bindingId = null, nowMs = null } = {}) {
    const state = await this._loadState();
    const now = nowMs ?? state.nowMs;
    const meta = metaOf(state.publication, state.distros.length);
    if (publicationId && state.publication?.id && publicationId !== state.publication.id) {
      return {
        status: 409,
        body: { meta, action: 'unavailable', reason: 'stale_publication', message: '版本已更新，请刷新页面。' },
      };
    }

    const entry = state.artifactIndex.get(artifactId);
    if (!entry) {
      return { status: 404, body: { meta, action: 'unavailable', reason: 'artifact_not_found' } };
    }
    const { art, release, track, distro } = entry;
    const entryInfo = entrypointInfo(release, art);

    const block =
      this._isTrackBlocked(state, distro.slug, track.code) ||
      this._isReleaseBlocked(state, release.id) ||
      this._isArtifactBlocked(state, artifactId);
    if (block) {
      return {
        status: 410,
        body: {
          meta,
          action: 'unavailable',
          reason: 'withdrawn',
          artifactId,
          filename: art.filename,
          directUrl: null,
          officialUrl: art.officialUrl,
          ...entryInfo,
          message: block,
        },
      };
    }

    if (hasDigestConflict(art.digests)) {
      return {
        status: 200,
        body: {
          meta,
          action: 'official_page',
          reason: 'digest_conflict_quarantined',
          artifactId,
          filename: art.filename,
          directUrl: null,
          officialUrl: art.officialUrl,
          ...entryInfo,
          message: '检测到官方校验摘要冲突，已暂停快捷下载，请前往官方确认。',
        },
      };
    }

    const candidates = [];
    for (const loc of art.locations ?? []) {
      if (bindingId && loc.bindingId !== bindingId) continue;
      if (this._isBindingBlocked(state, loc)) continue;
      if (loc.linkKind !== 'direct_file' && loc.linkKind !== 'compressed_archive') continue;

      const match = matchMirrorCandidate(art, release, loc, {
        requiredPathSegments: art.requiredPathSegments ?? [],
      });
      if (!match.matched) continue;

      if (loc.lastResult !== 'reachable') continue;
      if (!isProbeFresh(loc.lastOkAt, { nowMs: now })) continue;

      if (loc.validUntil) {
        const vu = Date.parse(loc.validUntil);
        if (Number.isNaN(vu) || vu <= now) continue;
      }
      candidates.push(loc);
    }

    if (candidates.length) {
      const picked = candidates[0];
      return {
        status: 200,
        body: {
          meta,
          action: 'direct',
          arch: art.arch,
          artifactId,
          bindingId: picked.bindingId,
          filename: art.filename,
          directUrl: picked.url,
          mirrorCode: picked.mirrorCode ?? 'official',
          mirror: toMirror(picked),
          checkedAt: picked.lastOkAt,
          validUntil: picked.validUntil,
          digests: art.digests ?? [],
          officialUrl: art.officialUrl,
          ...entryInfo,
        },
      };
    }

    return {
      status: 200,
      body: {
        meta,
        action: bindingId ? 'unavailable' : 'official_page',
        reason: bindingId ? 'selected_mirror_unavailable' : 'no_fresh_verified_mirror',
        artifactId,
        filename: art.filename,
        directUrl: null,
        officialUrl: art.officialUrl,
        ...entryInfo,
        message: bindingId
          ? '所选镜像目前无法确认可用，请重新选源或前往官方入口。'
          : '暂无 24 小时内有效探测且身份匹配的镜像，请前往官方入口下载。',
      },
    };
  }
}
