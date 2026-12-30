/**
 * EdgeOne Cloud Functions API handler (runtime-agnostic request/response router).
 * Can be mounted directly on EdgeOne Pages Cloud Functions or local Node HTTP/Express.
 * Repository methods may be synchronous (MemoryRepository) or asynchronous (MakersRepository).
 */
import { normalizeArch } from '../core/schema.js';
import { verifyInternalAuth } from './_lib/auth.js';

function notImplemented() {
  return {
    status: 501,
    headers: { 'Cache-Control': 'no-store' },
    body: { error: 'not_implemented' },
  };
}

export function createApiHandler({ repo, internalToken = null }) {
  return async function handleRequest({ method, path, query = {}, headers = {}, body = null }) {
    const m = String(method || 'GET').toUpperCase();
    const cleanPath = String(path || '/').replace(/\/+$/, '') || '/';

    // ── Public read APIs ─────────────────────────────────────
    if (m === 'GET' && cleanPath === '/api/distros') {
      return { status: 200, headers: { 'Cache-Control': 'no-store' }, body: await repo.listDistros() };
    }

    const distroMatch = cleanPath.match(/^\/api\/distros\/([^/]+)$/);
    if (m === 'GET' && distroMatch) {
      const slug = decodeURIComponent(distroMatch[1]);
      const distro = await repo.getDistro(slug);
      if (!distro) return { status: 404, headers: { 'Cache-Control': 'no-store' }, body: { error: 'distro_not_found' } };
      return { status: 200, headers: { 'Cache-Control': 'no-store' }, body: distro };
    }

    const mirrorsMatch = cleanPath.match(/^\/api\/artifacts\/([^/]+)\/mirrors$/);
    if (m === 'GET' && mirrorsMatch) {
      const artifactId = decodeURIComponent(mirrorsMatch[1]);
      const mirrors = await repo.getArtifactMirrors(artifactId);
      if (!mirrors) return { status: 404, headers: { 'Cache-Control': 'no-store' }, body: { error: 'artifact_not_found' } };
      return { status: 200, headers: { 'Cache-Control': 'no-store' }, body: { artifactId, mirrors } };
    }

    const resolveMatch = cleanPath.match(/^\/api\/artifacts\/([^/]+)\/resolve$/);
    if (m === 'GET' && resolveMatch) {
      const artifactId = decodeURIComponent(resolveMatch[1]);
      const res = await repo.resolveArtifact(artifactId, {
        publicationId: query.publication ?? null,
        bindingId: query.binding ?? null,
      });
      if (query.arch && res.body.action === 'direct' &&
          (typeof query.arch !== 'string' || !res.body.arch || normalizeArch(query.arch) !== normalizeArch(res.body.arch))) {
        return { status: 400, headers: { 'Cache-Control': 'no-store' },
          body: { action: 'unavailable', reason: 'architecture_mismatch', directUrl: null } };
      }
      return { status: res.status, headers: { 'Cache-Control': 'no-store' }, body: res.body };
    }

    // ── Internal authenticated write APIs ────────────────────
    if (cleanPath.startsWith('/api/internal/')) {
      const authHeader = headers.authorization ?? headers.Authorization ?? '';
      if (!verifyInternalAuth(authHeader, internalToken)) {
        return { status: 401, headers: { 'Cache-Control': 'no-store' }, body: { error: 'unauthorized' } };
      }

      if (m === 'POST' && cleanPath === '/api/internal/runs') {
        if (typeof repo.createRun !== 'function') return notImplemented();
        const res = await repo.createRun(body ?? {});
        return { status: res.status, headers: { 'Cache-Control': 'no-store' }, body: res.run };
      }

      const partMatch = cleanPath.match(/^\/api\/internal\/runs\/([^/]+)\/parts\/([^/]+)$/);
      if (m === 'PUT' && partMatch) {
        if (typeof repo.putPart !== 'function') return notImplemented();
        const res = await repo.putPart(decodeURIComponent(partMatch[1]), decodeURIComponent(partMatch[2]), body ?? {});
        return { status: res.status, headers: { 'Cache-Control': 'no-store' }, body: res };
      }

      const sealMatch = cleanPath.match(/^\/api\/internal\/runs\/([^/]+)\/seal$/);
      if (m === 'POST' && sealMatch) {
        if (typeof repo.sealRun !== 'function') return notImplemented();
        const res = await repo.sealRun(decodeURIComponent(sealMatch[1]));
        return { status: res.status, headers: { 'Cache-Control': 'no-store' }, body: res };
      }

      const pubMatch = cleanPath.match(/^\/api\/internal\/runs\/([^/]+)\/publish$/);
      if (m === 'POST' && pubMatch) {
        if (typeof repo.publishRun !== 'function') return notImplemented();
        const res = await repo.publishRun(decodeURIComponent(pubMatch[1]), body ?? {});
        return { status: res.status, headers: { 'Cache-Control': 'no-store' }, body: res };
      }

      if (m === 'POST' && cleanPath === '/api/internal/blocks') {
        if (typeof repo.addBlock !== 'function') return notImplemented();
        const block = await repo.addBlock({ ...(body ?? {}), actor: body?.actor ?? 'internal' });
        return { status: 201, headers: { 'Cache-Control': 'no-store' }, body: block };
      }
    }

    return { status: 404, headers: { 'Cache-Control': 'no-store' }, body: { error: 'not_found' } };
  };
}
