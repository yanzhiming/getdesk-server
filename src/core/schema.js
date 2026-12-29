/**
 * Core schema definitions, controlled vocabularies, and validators.
 * Zero external dependencies — shared by adapters, pipeline, and Cloud Functions.
 */

export const SCHEMA_VERSION = '2.0.0';

export const TRACK_MODELS = new Set(['fixed', 'rolling', 'selector', 'manual']);

export const TRACK_STATUSES = new Set([
  'complete',
  'partial',
  'deferred',
  'unavailable',
  'parse_error',
  'withdrawn',
]);

export const RELEASE_CHANNELS = new Set([
  'stable',
  'preview',
  'nightly',
  'beta_public', // e.g. Haiku R1/beta6 which is the official public release
]);

export const SUPPORT_KINDS = new Set([
  'lts',
  'standard',
  'rolling',
  'extended',
  'eol',
  'unknown',
]);

export const MEDIUM_TYPES = new Set([
  'desktop_iso',
  'netinst_iso',
  'dvd_iso',
  'live_iso',
  'offline_iso',
  'online_iso',
  'compressed_img',
  'archive_zip',
  'other',
]);

export const LINK_KINDS = new Set([
  'direct_file',
  'compressed_archive',
  'directory',
  'selector',
  'release_page',
  'login_page',
  'homepage',
]);

export const ENTRYPOINT_KINDS = new Set([
  'selector',
  'directory',
  'release_page',
  'login_page',
  'homepage',
]);

export const PROBE_RESULTS = new Set([
  'listed',
  'metadata_only',
  'reachable',
  'wrong_payload',
  'size_mismatch',
  'missing',
  'forbidden',
  'throttled',
  'quarantined',
  'unknown',
]);

export const CHECKSUM_ALGORITHMS = new Set(['sha256', 'sha512', 'sha1', 'md5']);
export const CHECKSUM_SCOPES = new Set(['download', 'extracted']);
export const SIGNATURE_STATUSES = new Set(['verified', 'present_unverified', 'unsigned', 'invalid', 'unknown']);

/** Controlled arch normalization: keep raw string separately in archRaw. */
export function normalizeArch(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (s === 'amd64' || s === 'x86_64' || s === 'x64' || s === '64bit' || s === '64-bit') return 'x86_64';
  if (s === 'arm64' || s === 'aarch64') return 'arm64';
  if (s === 'i386' || s === 'i686' || s === 'x86' || s === '32bit' || s === '32-bit') return 'i386';
  if (s === 'x86_gcc2h' || s === 'x86_gcc2') return 'x86_gcc2h';
  if (s === 'armhf' || s === 'armv7' || s === 'armv7l') return 'armhf';
  if (s === 'riscv64') return 'riscv64';
  if (s === 'loongarch64' || s === 'loong64') return 'loongarch64';
  if (s === 'snapdragon' || s === 'arm64-snapdragon') return 'arm64';
  return s;
}

/** Search group aliases so amd64 <-> x86_64 and arm64 <-> aarch64 match cleanly. */
export function archSearchAliases(arch) {
  const norm = normalizeArch(arch);
  if (norm === 'x86_64') return ['x86_64', 'amd64', 'x64'];
  if (norm === 'arm64') return ['arm64', 'aarch64'];
  if (norm === 'i386') return ['i386', 'i686', 'x86'];
  return [norm];
}

/** Normalize URL without mutating path case or query parameter semantics/order. */
export function normalizeUrl(rawUrl) {
  const u = new URL(String(rawUrl).trim());
  u.protocol = u.protocol.toLowerCase();
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) {
    u.port = '';
  }
  u.hash = '';
  return u.toString();
}

/** Detect file format from filename. */
export function detectFormat(filename) {
  const name = String(filename || '').toLowerCase();
  if (name.endsWith('.img.lzma')) return 'img.lzma';
  if (name.endsWith('.img.xz')) return 'img.xz';
  if (name.endsWith('.img.gz')) return 'img.gz';
  if (name.endsWith('.img.bz2')) return 'img.bz2';
  if (name.endsWith('.tar.xz')) return 'tar.xz';
  if (name.endsWith('.iso')) return 'iso';
  if (name.endsWith('.img')) return 'img';
  if (name.endsWith('.zip')) return 'zip';
  return 'unknown';
}

/** Validate a single adapter result object and return an array of error strings. */
export function validateAdapterResult(result) {
  const errors = [];
  if (!result || typeof result !== 'object') return ['adapter result must be an object'];
  if (!result.slug || typeof result.slug !== 'string') errors.push('missing slug');
  if (!Array.isArray(result.tracks)) {
    errors.push(`${result.slug}: tracks must be an array`);
    return errors;
  }

  for (const track of result.tracks) {
    const tCtx = `${result.slug}/${track?.code ?? '?'}`;
    if (!track?.code) errors.push(`${tCtx}: missing track.code`);
    if (!TRACK_STATUSES.has(track?.status)) errors.push(`${tCtx}: invalid status "${track?.status}"`);
    if (!Array.isArray(track?.releases)) {
      errors.push(`${tCtx}: releases must be an array`);
      continue;
    }

    for (const rel of track.releases) {
      const rCtx = `${tCtx}@${rel?.versionKey ?? '?'}`;
      if (!rel?.versionKey) errors.push(`${rCtx}: missing versionKey`);
      if (!rel?.versionRaw) errors.push(`${rCtx}: missing versionRaw`);
      if (rel?.buildKey === undefined || rel?.buildKey === null || rel?.buildKey === '') {
        errors.push(`${rCtx}: missing buildKey (use 'none' for fixed releases without build ID)`);
      }
      if (!RELEASE_CHANNELS.has(rel?.channel)) errors.push(`${rCtx}: invalid channel "${rel?.channel}"`);
      if (!SUPPORT_KINDS.has(rel?.supportKind)) errors.push(`${rCtx}: invalid supportKind "${rel?.supportKind}"`);

      const artifacts = rel?.artifacts ?? [];
      if (!Array.isArray(artifacts)) {
        errors.push(`${rCtx}: artifacts must be an array`);
        continue;
      }
      for (const art of artifacts) {
        const aCtx = `${rCtx}/${art?.filename ?? '?'}`;
        if (!art?.filename) errors.push(`${aCtx}: missing filename`);
        if (!art?.variant) errors.push(`${aCtx}: missing variant`);
        if (!art?.arch) errors.push(`${aCtx}: missing arch`);
        if (!MEDIUM_TYPES.has(art?.medium)) errors.push(`${aCtx}: invalid medium "${art?.medium}"`);
        if (art?.sizeBytes != null && (!Number.isInteger(art.sizeBytes) || art.sizeBytes <= 0)) {
          errors.push(`${aCtx}: sizeBytes must be a positive integer or null`);
        }
        for (const d of art?.digests ?? []) {
          if (!CHECKSUM_ALGORITHMS.has(d?.algorithm)) errors.push(`${aCtx}: invalid digest algorithm "${d?.algorithm}"`);
          if (!d?.digest || typeof d.digest !== 'string') errors.push(`${aCtx}: missing digest value`);
          if (!CHECKSUM_SCOPES.has(d?.scope)) errors.push(`${aCtx}: invalid digest scope "${d?.scope}"`);
        }
        for (const loc of art?.locations ?? []) {
          if (!loc?.url) errors.push(`${aCtx}: location missing url`);
          if (!LINK_KINDS.has(loc?.linkKind)) errors.push(`${aCtx}: invalid linkKind "${loc?.linkKind}"`);
        }
      }

      for (const ep of rel?.entrypoints ?? []) {
        if (!ENTRYPOINT_KINDS.has(ep?.kind)) errors.push(`${rCtx}: invalid entrypoint kind "${ep?.kind}"`);
        if (!ep?.url) errors.push(`${rCtx}: entrypoint missing url`);
      }
    }
  }
  return errors;
}

import {fileId} from './identity.js';
export function buildArtifactKey(art) {
  return fileId(art.slug,art.trackCode,art,{...art,arch:normalizeArch(art.arch)});
}
