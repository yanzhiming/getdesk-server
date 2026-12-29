/**
 * Idempotent chunked ingest client for EdgeOne Cloud Functions internal API.
 * Only holds a restricted internal token — never holds DB admin credentials.
 */
import { createHash } from 'node:crypto';

export class IngestClient {
  constructor({ baseUrl, internalToken, fetchImpl = globalThis.fetch }) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.internalToken = internalToken;
    this.fetchImpl = fetchImpl;
  }

  async _req(method, path, body) {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.internalToken}`,
      },
      body: body != null ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* non-JSON */
    }
    if (!res.ok) {
      const err = new Error(`Ingest API ${method} ${path} failed: HTTP ${res.status}`);
      err.status = res.status;
      err.body = json ?? text;
      throw err;
    }
    return json;
  }

  createRun(payload) {
    return this._req('POST', '/api/internal/runs', payload);
  }

  putPart(runId, partKey, records) {
    const payloadHash = createHash('sha256').update(JSON.stringify(records)).digest('hex');
    return this._req('PUT', `/api/internal/runs/${encodeURIComponent(runId)}/parts/${encodeURIComponent(partKey)}`, {
      payloadHash,
      records,
    });
  }

  sealRun(runId, payload) {
    return this._req('POST', `/api/internal/runs/${encodeURIComponent(runId)}/seal`, payload);
  }

  publishRun(runId, payload) {
    return this._req('POST', `/api/internal/runs/${encodeURIComponent(runId)}/publish`, payload);
  }
}
