/**
 * Constant-time internal bearer token verification for EdgeOne Cloud Functions.
 */
import { timingSafeEqual } from 'node:crypto';

export function verifyInternalAuth(authHeader, expectedToken) {
  if (!expectedToken || !authHeader) return false;
  const m = String(authHeader).match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const actual = Buffer.from(m[1], 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
