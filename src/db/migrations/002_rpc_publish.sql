-- Atomic publication RPC function for EdgeOne Makers PostgreSQL Data API (db.rpc)
-- Executes optimistic epoch check and active pointer switch in a single transaction.

CREATE OR REPLACE FUNCTION publish_run(
  p_run_id uuid,
  p_manifest_uri text,
  p_manifest_hash text,
  p_expected_epoch bigint
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path FROM CURRENT
AS $$
DECLARE
  v_run sync_runs%ROWTYPE;
  v_active publications%ROWTYPE;
  v_current_epoch bigint := 0;
  v_new_epoch bigint;
  v_pub_id uuid;
BEGIN
  -- Also serialize the first publication, when no active row exists.
  LOCK TABLE publications IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO v_active FROM publications WHERE is_active = true FOR UPDATE;
  IF FOUND THEN
    v_current_epoch := v_active.epoch;
  END IF;

  SELECT * INTO v_run FROM sync_runs WHERE id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'run_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_run.state = 'published' THEN
    RETURN jsonb_build_object('status', 'already_published', 'runId', p_run_id);
  END IF;

  IF v_run.state <> 'sealed' THEN
    RAISE EXCEPTION 'run_not_sealed' USING ERRCODE = 'P0001';
  END IF;

  IF v_run.expected_parts < 1 OR jsonb_typeof(v_run.parts) <> 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(v_run.parts)) <> v_run.expected_parts
     OR v_run.report->>'blocked' IS DISTINCT FROM 'false'
     OR p_manifest_hash IS NULL OR v_run.report->>'manifestHash' IS DISTINCT FROM p_manifest_hash THEN
    RAISE EXCEPTION 'invalid_sealed_run';
  END IF;

  IF v_current_epoch IS DISTINCT FROM p_expected_epoch OR v_current_epoch <> v_run.base_epoch
    OR v_active.id IS DISTINCT FROM v_run.parent_publication_id THEN
    RAISE EXCEPTION 'epoch_conflict: expected %, current %', p_expected_epoch, v_current_epoch
      USING ERRCODE = '40001';
  END IF;

  v_new_epoch := v_current_epoch + 1;

  IF v_active.id IS NOT NULL THEN
    UPDATE publications SET is_active = false, state = 'superseded' WHERE id = v_active.id;
  END IF;

  INSERT INTO publications (run_id, parent_id, epoch, manifest_uri, manifest_hash, state, is_active, published_at)
  VALUES (p_run_id, v_active.id, v_new_epoch, p_manifest_uri, p_manifest_hash, 'published', true, now())
  RETURNING id INTO v_pub_id;

  INSERT INTO publication_items (publication_id, track_id, distro_slug, payload)
    SELECT v_pub_id,t.id,d.slug,part.value
    FROM jsonb_each(v_run.parts) part
    JOIN distros d ON d.slug = part.value->>'slug' AND d.enabled
    JOIN tracks t ON t.distro_id=d.id AND t.code=part.value->>'code' AND t.enabled
    WHERE part.key=d.slug || '/' || t.code;
  IF (SELECT count(*) FROM publication_items WHERE publication_id=v_pub_id) <> v_run.expected_parts THEN
    RAISE EXCEPTION 'unknown_track_or_incomplete_publication';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM publication_items i,
      LATERAL jsonb_array_elements(i.payload->'releases') r,
      LATERAL jsonb_array_elements(r->'artifacts') a
    WHERE i.publication_id=v_pub_id AND jsonb_array_length(a->'locations')>0
  ) THEN RAISE EXCEPTION 'empty_publication'; END IF;

  UPDATE sync_runs SET state = 'published', finished_at = now() WHERE id = p_run_id;

  RETURN jsonb_build_object(
    'status', 'published',
    'publicationId', v_pub_id,
    'epoch', v_new_epoch,
    'manifestHash', p_manifest_hash
  );
END;
$$;

REVOKE ALL ON FUNCTION publish_run(uuid,text,text,bigint) FROM PUBLIC;

-- Makers Data API server requests run as service_role (secret key). Grant
-- execute explicitly; keep anonymous/authenticated roles denied.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION publish_run(uuid,text,text,bigint) TO service_role';
  END IF;
END;
$$;
