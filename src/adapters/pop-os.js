/**
 * Pop!_OS adapter using official System76 builds API (no brute-force build probing).
 * API returns: { version, channel, build, url, size, sha_sum }
 */
import { makeTrackResult, makeRelease, makeArtifact } from './_helpers.js';

const API_BASE = 'https://api.pop-os.org/builds';
const TARGETS = [
  ['26.04', 'generic', 'amd64', 'Generic（Intel/AMD 标准安装）', 'lts'],
  ['26.04', 'nvidia', 'amd64', 'NVIDIA 版（预装闭源驱动）', 'lts'],
  ['26.04', 'generic', 'arm64', 'Generic（ARM64）', 'lts'],
  ['24.04', 'generic', 'amd64', 'Generic（Intel/AMD 标准安装）', 'lts'],
  ['24.04', 'nvidia', 'amd64', 'NVIDIA 版（预装闭源驱动）', 'lts'],
];

export default {
  slug: 'pop-os',
  name: 'Pop!_OS',
  tracks: [{ code: 'mainline', label: 'Pop!_OS 官方构建', model: 'fixed' }],
  sourceIds: ['pop-os-api'],

  async discover(ctx) {
    const byVersion = new Map();
    const errors = [];

    for (const [ver, channel, arch, variant, supportKind] of TARGETS) {
      const url = `${API_BASE}/${ver}/${channel}?arch=${arch}`;
      const obs = await ctx.http.getText(url, {
        allowedHosts: ['api.pop-os.org'],
        headers: { Accept: 'application/json' },
      });
      if (!obs.ok) {
        errors.push(`${ver}/${channel}/${arch}: ${obs.error || `HTTP ${obs.status}`}`);
        continue;
      }
      let data;
      try {
        data = JSON.parse(obs.text);
        if (data.version !== ver || data.channel !== channel || !data.build ||
            !data.url?.startsWith('https://iso.pop-os.org/'+ver+'/'+arch+'/'+channel+'/'+data.build+'/')) {
          throw new Error('unexpected build identity');
        }
      } catch (e) {
        errors.push(`${ver}/${channel}/${arch}: parse_error ${e.message}`);
        continue;
      }

      const filename = String(data.url).split('/').pop();
      const sizeBytes = Number.isInteger(Number(data.size)) && Number(data.size) > 0 ? Number(data.size) : null;
      const sha256 = typeof data.sha_sum === 'string' && /^[0-9a-f]{64}$/i.test(data.sha_sum)
        ? data.sha_sum.toLowerCase()
        : null;

      const key = ver + '/' + data.build;
      if (!byVersion.has(key)) byVersion.set(key, { ver, supportKind, buildKey: String(data.build), artifacts: [], evidenceUrl: url, fetchedAt: obs.checkedAt });
      byVersion.get(key).artifacts.push(makeArtifact({
        variant,
        archRaw: arch,
        device: channel,
        medium: 'desktop_iso',
        filename,
        sizeBytes,
        digests: sha256
          ? [{ algorithm: 'sha256', digest: sha256, scope: 'download', signatureStatus: 'unknown', sourceUrl: url }]
          : [],
        locations: [{
          mirrorCode: 'pop-os-official',
          url: data.url,
          linkKind: 'direct_file',
          evidence: url,
        }],
        requiredPathSegments: [ver, arch, channel, String(data.build)],
      }));
    }

    const releases = [...byVersion.values()].map(info => makeRelease({
      versionKey: info.ver,
      versionRaw: info.ver,
      series: info.ver,
      buildKey: info.buildKey,
      channel: 'stable',
      supportKind: info.supportKind,
      artifacts: info.artifacts,
      evidence: { sourceUrl: info.evidenceUrl, fetchedAt: info.fetchedAt, locator: 'api.pop-os.org/builds' },
    }));

    return {
      slug: 'pop-os',
      tracks: [makeTrackResult({
        code: 'mainline',
        label: 'Pop!_OS 官方构建',
        status: releases.length ? (errors.length ? 'partial' : 'complete') : 'unavailable',
        coverage: { scoped: true },
        releases,
        errors,
      })],
    };
  },
};
