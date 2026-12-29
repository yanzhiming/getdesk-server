-- GetDesk Backend v2 — Simplified 13-Table PostgreSQL Schema
-- All timestamps are UTC timestamptz. Facts & audit records use RESTRICT FKs.

-- PostgreSQL 13+ provides gen_random_uuid() without extensions.

-- 1. distros (editorial metadata separated from collector output)
CREATE TABLE distros (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text NOT NULL UNIQUE,
  name         text NOT NULL,
  homepage     text,
  aliases      text[] NOT NULL DEFAULT '{}',
  enabled      boolean NOT NULL DEFAULT true,
  editorial    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- 2. tracks (independent update lines per distro, e.g. Ubuntu mainline vs kubuntu, Mint vs LMDE)
CREATE TABLE tracks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  distro_id      uuid NOT NULL REFERENCES distros(id) ON DELETE RESTRICT,
  code           text NOT NULL,
  label          text NOT NULL,
  model          text NOT NULL CHECK (model IN ('fixed', 'rolling', 'selector', 'manual')),
  policy         jsonb NOT NULL DEFAULT '{}'::jsonb,
  sources        jsonb NOT NULL DEFAULT '[]'::jsonb,
  policy_version integer NOT NULL DEFAULT 1,
  enabled        boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (distro_id, code)
);

-- 3. mirrors (includes operator-level low-frequency rate-limit ledger)
CREATE TABLE mirrors (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE,
  name            text NOT NULL,
  host            text NOT NULL,
  region          text NOT NULL CHECK (region IN ('cn', 'global')),
  org             text NOT NULL,
  operator_key    text NOT NULL,
  enabled         boolean NOT NULL DEFAULT true,
  max_concurrency integer NOT NULL DEFAULT 1 CHECK (max_concurrency >= 1),
  daily_limit     integer NOT NULL DEFAULT 10 CHECK (daily_limit >= 1),
  min_interval_ms integer NOT NULL DEFAULT 60000 CHECK (min_interval_ms >= 0),
  daily_date      date,
  daily_count     integer NOT NULL DEFAULT 0,
  next_allowed_at timestamptz,
  cooldown_until  timestamptz,
  last_status     integer,
  last_reason     text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- 4. sync_runs (batch lifecycle + idempotent parts stored cleanly)
CREATE TABLE sync_runs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_key           text NOT NULL UNIQUE,
  kind                  text NOT NULL CHECK (kind IN ('collect', 'probe', 'manual', 'import')),
  parent_publication_id uuid,
  base_epoch            bigint NOT NULL DEFAULT 0,
  rules_commit          text,
  schema_version        text NOT NULL,
  expected_parts        integer NOT NULL DEFAULT 0,
  parts                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  state                 text NOT NULL CHECK (state IN ('open', 'sealed', 'published', 'failed')),
  report                jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at            timestamptz NOT NULL DEFAULT now(),
  finished_at           timestamptz
);

-- 5. source_observations (raw HTTP evidence metadata; 304 reuses previous body_hash)
CREATE TABLE source_observations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id                uuid NOT NULL REFERENCES sync_runs(id) ON DELETE RESTRICT,
  source_id             text NOT NULL,
  requested_url         text NOT NULL,
  final_url             text,
  status_code           integer,
  etag                  text,
  body_hash             text,
  reused_observation_id uuid REFERENCES source_observations(id) ON DELETE RESTRICT,
  outcome               text NOT NULL,
  checked_at            timestamptz NOT NULL DEFAULT now()
);

-- 6. releases
CREATE TABLE releases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  track_id        uuid NOT NULL REFERENCES tracks(id) ON DELETE RESTRICT,
  version_key     text NOT NULL,
  version_raw     text NOT NULL,
  series          text NOT NULL,
  build_key       text NOT NULL DEFAULT 'none',
  channel         text NOT NULL CHECK (channel IN ('stable', 'preview', 'nightly', 'beta_public')),
  support_kind    text NOT NULL CHECK (support_kind IN ('lts', 'standard', 'rolling', 'extended', 'eol', 'unknown')),
  released_on     date,
  supported_until date,
  codename        text,
  sort_key        jsonb NOT NULL,
  evidence        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (track_id, version_key, build_key, channel)
);

-- 7. artifacts (digests & aux_links consolidated into structured JSONB columns)
CREATE TABLE artifacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id   uuid NOT NULL REFERENCES releases(id) ON DELETE RESTRICT,
  variant      text NOT NULL,
  arch         text NOT NULL,
  arch_raw     text NOT NULL,
  device       text NOT NULL DEFAULT 'generic',
  medium       text NOT NULL CHECK (medium IN ('desktop_iso', 'netinst_iso', 'dvd_iso', 'live_iso', 'offline_iso', 'online_iso', 'compressed_img', 'archive_zip', 'other')),
  filename     text NOT NULL,
  format       text NOT NULL,
  revision     integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  size_bytes   bigint CHECK (size_bytes IS NULL OR size_bytes > 0),
  digests      jsonb NOT NULL DEFAULT '[]'::jsonb,
  aux_links    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (release_id, arch, device, medium, filename, revision)
);

-- 8. entrypoints (selectors, release pages, login portals — never fabricated as artifacts)
CREATE TABLE entrypoints (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  track_id        uuid NOT NULL REFERENCES tracks(id) ON DELETE RESTRICT,
  release_id      uuid REFERENCES releases(id) ON DELETE RESTRICT,
  kind            text NOT NULL CHECK (kind IN ('selector', 'directory', 'release_page', 'login_page', 'homepage')),
  url             text NOT NULL,
  requires_login  boolean NOT NULL DEFAULT false,
  last_checked_at timestamptz,
  evidence        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX one_entrypoint_with_release
  ON entrypoints (track_id, release_id, kind, url) WHERE release_id IS NOT NULL;
CREATE UNIQUE INDEX one_entrypoint_without_release
  ON entrypoints (track_id, kind, url) WHERE release_id IS NULL;

-- 9. artifact_mirrors (includes current health status columns — consolidates binding_health)
CREATE TABLE artifact_mirrors (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  artifact_id     uuid NOT NULL REFERENCES artifacts(id) ON DELETE RESTRICT,
  mirror_id       uuid NOT NULL REFERENCES mirrors(id) ON DELETE RESTRICT,
  url             text NOT NULL,
  normalized_url  text NOT NULL,
  link_kind       text NOT NULL CHECK (link_kind IN ('direct_file', 'compressed_archive', 'directory', 'selector', 'release_page', 'login_page', 'homepage')),
  identity_state  text NOT NULL DEFAULT 'exact' CHECK (identity_state IN ('exact', 'ambiguous', 'quarantined')),
  listed_at       timestamptz NOT NULL DEFAULT now(),
  bound_at        timestamptz NOT NULL DEFAULT now(),
  retired_at      timestamptz,
  generation      bigint NOT NULL DEFAULT 1,
  last_seq        bigint NOT NULL DEFAULT 0,
  last_result     text NOT NULL DEFAULT 'listed' CHECK (last_result IN ('listed', 'metadata_only', 'reachable', 'wrong_payload', 'size_mismatch', 'missing', 'forbidden', 'throttled', 'quarantined', 'unknown')),
  last_checked_at timestamptz,
  last_ok_at      timestamptz,
  valid_until     timestamptz,
  failure_streak  integer NOT NULL DEFAULT 0,
  object_tag      text,
  evidence        jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX one_active_file_per_url
  ON artifact_mirrors (normalized_url) WHERE retired_at IS NULL;

-- 10. mirror_probes (bounded event log; prune old rows by retention policy)
CREATE TABLE mirror_probes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  binding_id    uuid NOT NULL REFERENCES artifact_mirrors(id) ON DELETE RESTRICT,
  generation    bigint NOT NULL,
  job_key       text NOT NULL UNIQUE,
  seq           bigint NOT NULL,
  region        text,
  started_at    timestamptz NOT NULL,
  finished_at   timestamptz,
  method        text NOT NULL,
  final_url     text,
  http_status   integer,
  content_type  text,
  total_bytes   bigint,
  bytes_read    bigint NOT NULL DEFAULT 0,
  etag          text,
  result        text NOT NULL,
  error_code    text,
  UNIQUE (binding_id, generation, seq)
);

-- 11. publications (immutable release pointers with epoch optimistic locking)
CREATE TABLE publications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id        uuid NOT NULL UNIQUE REFERENCES sync_runs(id) ON DELETE RESTRICT,
  parent_id     uuid REFERENCES publications(id) ON DELETE RESTRICT,
  epoch         bigint NOT NULL UNIQUE,
  manifest_uri  text,
  manifest_hash text NOT NULL,
  state         text NOT NULL CHECK (state IN ('candidate', 'published', 'superseded', 'rolled_back')),
  is_active     boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz
);

CREATE UNIQUE INDEX one_active_publication
  ON publications (is_active) WHERE is_active = true;

-- 12. publication_items (maps publication x track -> published JSON payload snapshot)
CREATE TABLE publication_items (
  publication_id uuid NOT NULL REFERENCES publications(id) ON DELETE RESTRICT,
  track_id       uuid NOT NULL REFERENCES tracks(id) ON DELETE RESTRICT,
  distro_slug    text NOT NULL,
  payload        jsonb NOT NULL,
  PRIMARY KEY (publication_id, track_id)
);

-- 13. blocks (live withdrawal / quarantine overrides — never undone by snapshot rollback)
CREATE TABLE blocks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  track_id         uuid REFERENCES tracks(id) ON DELETE RESTRICT,
  release_id       uuid REFERENCES releases(id) ON DELETE RESTRICT,
  artifact_id      uuid REFERENCES artifacts(id) ON DELETE RESTRICT,
  binding_id       uuid REFERENCES artifact_mirrors(id) ON DELETE RESTRICT,
  reason           text NOT NULL,
  actor            text NOT NULL,
  blocked_at       timestamptz NOT NULL DEFAULT now(),
  lifted_at        timestamptz,
  lifted_by        text,
  lift_reason      text,
  CHECK (num_nonnulls(track_id, release_id, artifact_id, binding_id) = 1)
);

CREATE INDEX idx_lookup_mirrors ON artifact_mirrors (artifact_id, mirror_id) WHERE retired_at IS NULL;
CREATE INDEX idx_probe_history ON mirror_probes (binding_id, started_at DESC);
CREATE INDEX idx_obs_source_history ON source_observations (source_id, checked_at DESC);
CREATE INDEX idx_release_track ON releases (track_id, series, channel);
CREATE INDEX idx_live_artifact_blocks ON blocks (artifact_id) WHERE lifted_at IS NULL AND artifact_id IS NOT NULL;
CREATE INDEX idx_live_track_blocks ON blocks (track_id) WHERE lifted_at IS NULL AND track_id IS NOT NULL;
CREATE INDEX idx_live_binding_blocks ON blocks (binding_id) WHERE lifted_at IS NULL AND binding_id IS NOT NULL;
