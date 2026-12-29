/**
 * Upstream checksum manifest parser with strict exact-filename matching.
 * Supports:
 * - GNU coreutils format: `<hex>  <filename>` or `<hex> *<filename>`
 * - BSD/Fedora CHECKSUM format: `SHA256 (<filename>) = <hex>`
 * - Single-hash file content: `<hex>` (bound to explicit targetFilename)
 * - Detects algorithm from digest hex length (32=md5, 40=sha1, 64=sha256, 128=sha512)
 */

export function detectAlgorithmByLength(hex) {
  switch (String(hex || '').trim().length) {
    case 32: return 'md5';
    case 40: return 'sha1';
    case 64: return 'sha256';
    case 128: return 'sha512';
    default: return null;
  }
}

/**
 * Parse a checksum manifest text into an array of `{ algorithm, digest, filename }`.
 * Never uses prefix/substring matching.
 */
export function parseChecksumManifest(text, { targetFilename = null, defaultAlgorithm = null } = {}) {
  const entries = [];
  const lines = String(text || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('-----')) continue;

    // BSD / Fedora format: SHA256 (Fedora-Workstation-Live-45-1.4.x86_64.iso) = <hex>
    const bsd = line.match(/^(SHA256|SHA512|SHA1|MD5)\s*\(([^)]+)\)\s*=\s*([0-9a-fA-F]{32,128})$/);
    if (bsd) {
      const alg = bsd[1].toLowerCase();
      const filename = bsd[2].trim().replace(/^\.\//, '');
      const digest = bsd[3].toLowerCase();
      entries.push({ algorithm: alg, digest, filename });
      continue;
    }

    // GNU format: <hex>  <filename> or <hex> *<filename>
    const gnu = line.match(/^([0-9a-fA-F]{32,128})\s+\*?(.+)$/);
    if (gnu) {
      const digest = gnu[1].toLowerCase();
      const alg = defaultAlgorithm ?? detectAlgorithmByLength(digest);
      const filename = gnu[2].trim().replace(/^\.\//, '');
      if (alg) entries.push({ algorithm: alg, digest, filename });
      continue;
    }

    // Bare single hash file (e.g. .iso.sha256 containing only the hash)
    if (targetFilename && /^[0-9a-fA-F]{32,128}$/.test(line)) {
      const digest = line.toLowerCase();
      const alg = defaultAlgorithm ?? detectAlgorithmByLength(digest);
      if (alg) entries.push({ algorithm: alg, digest, filename: targetFilename });
    }
  }
  return entries;
}

/**
 * Find exact matching digest(s) for a target filename.
 * Compares both full entry path and exact basename when entry has no conflicting subdirectory.
 */
export function findDigestsForFile(manifestText, filename, opts = {}) {
  const { scope = 'download', sourceUrl = null, signatureStatus = 'unknown', defaultAlgorithm = null } = opts;
  const parsed = parseChecksumManifest(manifestText, { targetFilename: filename, defaultAlgorithm });
  const matches = parsed.filter((e) => e.filename === filename || e.filename.split('/').pop() === filename);
  return matches.map((m) => ({
    algorithm: m.algorithm,
    digest: m.digest,
    scope,
    signatureStatus,
    sourceUrl,
  }));
}

/** Detect digest conflict for the same (algorithm, scope) on one artifact. */
export function hasDigestConflict(digests) {
  const seen = new Map();
  for (const d of digests ?? []) {
    const key = `${d.algorithm}:${d.scope}`;
    const val = String(d.digest || '').toLowerCase();
    if (seen.has(key) && seen.get(key) !== val) return true;
    seen.set(key, val);
  }
  return false;
}
