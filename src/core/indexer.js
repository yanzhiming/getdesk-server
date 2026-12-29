/**
 * Directory index parser (reused & cleaned up from Sync-Mirror-ISO/src/indexer.js).
 * Supports Nginx autoindex, Apache autoindex, fancyindex JSON, and MirrorZ JSON.
 */

const ANCHOR_RE = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const HREF_RE = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const DATE_PATTERNS = [
  /(\d{2}-[A-Za-z]{3}-\d{4}\s+\d{2}:\d{2})/,
  /(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/,
  /(\d{4}-\d{2}-\d{2})/,
];
const DOMAIN_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.(?:com|cn|org|net|edu|gov|io|info|me|co|tv|dev|app|xyz|top)$/i;

function decodeSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function stripTags(s) {
  return s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).trim();
}

function baseName(href) {
  const clean = href.split(/[?#]/)[0].replace(/\/+$/, '');
  const parts = clean.split('/');
  return parts[parts.length - 1] || '';
}

function parseDateFrom(text) {
  for (const re of DATE_PATTERNS) {
    const m = text.match(re);
    if (m) return m[1];
  }
  return null;
}

export function parseHtmlIndex(html, baseUrl) {
  const entries = [];
  const seen = new Set();
  let baseOrigin = null;
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    baseOrigin = null;
  }

  for (const m of String(html || '').matchAll(ANCHOR_RE)) {
    const attrs = m[1] || '';
    const label = stripTags(m[2] || '');
    const hrefMatch = attrs.match(HREF_RE);
    if (!hrefMatch) continue;
    const rawHref = (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '').trim();
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('?')) continue;

    let abs;
    try {
      abs = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    if (baseOrigin && abs.origin !== baseOrigin) continue;

    const href = abs.href;
    let name = decodeSafe(baseName(href));
    if (!name) name = decodeSafe(label).replace(/\/+$/, '');
    if (!name || name === '.' || name === '..' || href.endsWith('/..') || href.endsWith('/.')) continue;
    if (DOMAIN_RE.test(name)) continue;

    const raw = m[0];
    const isDir = href.endsWith('/') || label.endsWith('/') || /\[(?:DIR|目录)\]/i.test(raw);
    const key = `${name}|${isDir}`;
    if (seen.has(key)) continue;
    seen.add(key);

    entries.push({ name, href, isDir, mtime: parseDateFrom(raw) });
  }
  return entries;
}

export function parseJsonIndex(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const list = Array.isArray(data) ? data : Array.isArray(data?.files) ? data.files : Array.isArray(data?.data) ? data.data : null;
  if (!list) return null;
  return list
    .map((it) => {
      if (typeof it === 'string') return { name: it.replace(/\/+$/, ''), isDir: it.endsWith('/'), mtime: null };
      const name = it.name ?? it.filename ?? it.title ?? '';
      if (!name) return null;
      const type = String(it.type ?? '').toLowerCase();
      const isDir = type === 'directory' || type === 'dir' || type === 'folder' || name.endsWith('/');
      return { name: name.replace(/\/+$/, ''), href: it.url ?? it.path ?? name, isDir, mtime: it.mtime ?? it.modified ?? it.time ?? null };
    })
    .filter(Boolean);
}

export function parseIndex(text, baseUrl, contentType = '') {
  const body = String(text || '').trim();
  if (!body) return { kind: 'empty', entries: [] };
  if (contentType.includes('json') || body.startsWith('[') || body.startsWith('{')) {
    const jsonEntries = parseJsonIndex(body);
    if (jsonEntries) return { kind: 'json', entries: jsonEntries };
  }
  return { kind: 'html', entries: parseHtmlIndex(body, baseUrl) };
}

export function splitDirEntries(entries) {
  return {
    dirs: [...new Set(entries.filter((e) => e.isDir && !e.name.startsWith('.')).map((e) => e.name))],
    files: [...new Set(entries.filter((e) => !e.isDir).map((e) => e.name))],
  };
}
