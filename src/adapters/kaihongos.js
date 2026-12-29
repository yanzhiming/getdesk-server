/**
 * KaihongOS adapter (manual maintenance).
 * - Official download portal requires login; no public automated API.
 * - Never fabricates direct ISO artifacts; exposes login entrypoint only.
 */
import { makeTrackResult, makeRelease } from './_helpers.js';

const LOGIN_PORTAL = 'https://developer.kaihong.com/freedownload';
const PLATFORM_HOME = 'https://developer.kaihong.com/X86';

export default {
  slug: 'kaihongos',
  name: '深开鸿 KaihongOS',
  tracks: [{ code: 'manual', label: '官方登录下载入口（人工维护）', model: 'manual' }],
  sourceIds: ['kaihongos-manual'],

  async discover(ctx) {
    return {
      slug: 'kaihongos',
      tracks: [makeTrackResult({
        code: 'manual',
        label: '官方登录下载入口（人工维护）',
        status: 'complete',
        coverage: { scoped: true, manual: true },
        releases: [makeRelease({
          versionKey: 'official-portal',
          versionRaw: '官方版本待人工复核',
          series: 'manual',
          buildKey: 'manual',
          channel: 'stable',
          supportKind: 'unknown',
          artifacts: [],
          entrypoints: [
            { kind: 'login_page', url: LOGIN_PORTAL, requiresLogin: true },
            { kind: 'homepage', url: PLATFORM_HOME, requiresLogin: false },
          ],
          evidence: { sourceUrl: LOGIN_PORTAL, fetchedAt: new Date(ctx.now ?? Date.now()).toISOString(), locator: 'manual_registry' },
        })],
      })],
    };
  },
};
