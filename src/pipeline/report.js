/**
 * Data quality report generator (JSON + Markdown).
 */

export function buildQualityReport({ publicationId, generatedAt, mergedState, mergeDecisions = [], validation = null }) {
  let trackCount = 0;
  let completeTracks = 0;
  let unavailableTracks = 0;
  let releaseCount = 0;
  let artifactCount = 0;
  let entrypointOnlyReleases = 0;
  let artifactsWithDigest = 0;
  let artifactsWithChecksumUrl = 0;
  let directLocationCount = 0;
  const trackSummaries = [];

  for (const [slug, ds] of Object.entries(mergedState)) {
    for (const track of Object.values(ds.tracks ?? {})) {
      trackCount += 1;
      if (track.status === 'complete' || track.status === 'partial') completeTracks += 1;
      if (track.status === 'unavailable' || track.status === 'parse_error') unavailableTracks += 1;

      let tArtifacts = 0;
      let tEntrypoints = 0;
      for (const rel of track.releases ?? []) {
        releaseCount += 1;
        const arts = rel.artifacts ?? [];
        const eps = rel.entrypoints ?? [];
        if (arts.length === 0 && eps.length > 0) entrypointOnlyReleases += 1;
        tArtifacts += arts.length;
        tEntrypoints += eps.length;
        for (const a of arts) {
          artifactCount += 1;
          if (a.digests?.length) artifactsWithDigest += 1;
          if (a.auxLinks?.checksumUrl) artifactsWithChecksumUrl += 1;
          directLocationCount += (a.locations ?? []).filter((l) => l.linkKind === 'direct_file' || l.linkKind === 'compressed_archive').length;
        }
      }
      trackSummaries.push({
        slug,
        track: track.code,
        status: track.status,
        releases: (track.releases ?? []).length,
        artifacts: tArtifacts,
        entrypoints: tEntrypoints,
      });
    }
  }

  return {
    publicationId,
    generatedAt,
    metrics: {
      distroCount: Object.keys(mergedState).length,
      trackCount,
      completeTracks,
      unavailableTracks,
      releaseCount,
      artifactCount,
      entrypointOnlyReleases,
      artifactsWithDigest,
      artifactsWithChecksumUrl,
      directLocationCount,
      digestCoverage: artifactCount ? Number((artifactsWithDigest / artifactCount).toFixed(4)) : 0,
      checksumUrlCoverage: artifactCount ? Number((artifactsWithChecksumUrl / artifactCount).toFixed(4)) : 0,
    },
    validation: validation ?? { ok: true, blocked: false, issues: [], quarantinedTracks: [] },
    mergeDecisions,
    tracks: trackSummaries,
  };
}

export function formatQualityReportMarkdown(report) {
  const m = report.metrics;
  const lines = [
    `# GetDesk 数据质量报告 · ${report.publicationId}`,
    '',
    `生成时间：${report.generatedAt}`,
    '',
    '## 汇总指标',
    '',
    '| 指标 | 数值 |',
    '| --- | ---: |',
    `| 发行版数 | ${m.distroCount} |`,
    `| 合并后产品线（含历史数据） | ${m.trackCount} |`,
    `| 版本条目 | ${m.releaseCount}（其中纯官方入口 ${m.entrypointOnlyReleases}） |`,
    `| 候选文件 (artifacts) | ${m.artifactCount} |`,
    `| 含摘要文件数 | ${m.artifactsWithDigest}（${(m.digestCoverage * 100).toFixed(1)}%） |`,
    `| 含校验清单 URL | ${m.artifactsWithChecksumUrl}（${(m.checksumUrlCoverage * 100).toFixed(1)}%） |`,
    `| 直链/压缩包位置数 | ${m.directLocationCount} |`,
    '',
  ];

  lines.push('本轮自动解析样本的发行版 '+m.collectedDistros+'，产品线 '+m.collectedTracks+'，人工入口 '+m.manualTracks+'，整条沿用旧数据 '+m.retainedTracks+'。',
    '唯一文件 '+m.uniqueFiles+'，重复 ID '+m.duplicateIds+'，缺少位置已排除 '+m.missingLocations+'。',
    '国内目录匹配 '+m.catalogMatches+' 个独立地址，其中新增 '+m.catalogAdded+' 个。目录命中不代表当前可用。','',
    '## 版本变化','','| 发行版 | 最新 | 推荐 | 原记录 | 新记录 |','|---|---|---|---:|---:|');
  for (const d of report.changes ?? []) lines.push('| '+[d.slug,d.latest ?? '—',d.recommended ?? '—',d.before.length,d.after.length].join(' | ')+' |');
  lines.push('');
  lines.push('## 缺少可确认地址的文件','');
  for (const f of report.excludedFiles ?? []) lines.push('- '+f.slug+' / '+f.track+' · '+f.filename);
  lines.push('','## 沿用上一批次的产品线','');
  for (const decision of (report.mergeDecisions ?? []).filter(d=>d.action.startsWith('kept_previous'))) {
    lines.push('- '+decision.slug+' / '+decision.track+' · '+decision.reason);
  }
  lines.push('');
  lines.push('','## 各发行版版本变化','','产品线、版本和构建号按组列出。','');
  for (const d of report.changes ?? []) {
    const added = d.after.filter(x=>!d.before.includes(x));
    const removed = d.before.filter(x=>!d.after.includes(x));
    lines.push('- '+d.slug+'　新增 '+(added.join('、') || '无')+'　移出当前列表 '+(removed.join('、') || '无'));
  }
  lines.push('');
  const issues = report.validation?.issues ?? [];
  if (issues.length) {
    lines.push('## 校验告警', '');
    for (const i of issues) {
      lines.push(`- **[${i.level}] ${i.code}** ${i.slug ?? ''}${i.track ? '/' + i.track : ''}: ${i.message}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
