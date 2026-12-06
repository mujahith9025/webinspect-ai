-- Phase 18: ML Consent, Opt-Out, Anonymized Versioned Datasets & Model Registry (Data Collection Only)

CREATE TABLE IF NOT EXISTS public.ml_consent_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  opted_in boolean NOT NULL DEFAULT false,
  consent_version text NOT NULL DEFAULT 'ml-consent-v1',
  consented_at timestamptz,
  opted_out_at timestamptz,
  purged_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ml_dataset_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version text NOT NULL UNIQUE,
  schema_hash text NOT NULL,
  description text NOT NULL,
  is_frozen boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ml_dataset_samples (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_version_id uuid NOT NULL REFERENCES public.ml_dataset_versions(id) ON DELETE CASCADE,
  source_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sample_kind text NOT NULL CHECK (sample_kind IN ('audit_telemetry', 'page_structure', 'finding_feedback')),
  anon_host_hash text NOT NULL,
  anon_subject_hash text NOT NULL,
  scoring_version text NOT NULL,
  has_measured_cwv boolean NOT NULL DEFAULT false,
  is_synthetic_excluded boolean NOT NULL DEFAULT false,
  features_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dataset_version_id, sample_kind, anon_subject_hash)
);

CREATE INDEX IF NOT EXISTS ml_dataset_samples_kind_version_idx
  ON public.ml_dataset_samples (sample_kind, dataset_version_id);

CREATE INDEX IF NOT EXISTS ml_dataset_samples_source_user_idx
  ON public.ml_dataset_samples (source_user_id);

CREATE INDEX IF NOT EXISTS ml_dataset_samples_real_host_idx
  ON public.ml_dataset_samples (sample_kind, anon_host_hash)
  WHERE is_synthetic_excluded = false;

CREATE TABLE IF NOT EXISTS public.ml_model_registry (
  model_key text PRIMARY KEY CHECK (model_key IN ('anomaly_detector', 'content_clusterer', 'priority_tuner')),
  active_version text,
  previous_version text,
  status text NOT NULL DEFAULT 'not_released' CHECK (status IN ('not_released', 'candidate', 'active', 'rolled_back', 'disabled')),
  kill_switch_engaged boolean NOT NULL DEFAULT true,
  min_hosts_required integer NOT NULL,
  min_samples_required integer NOT NULL,
  baseline_name text NOT NULL,
  agreed_metric_name text NOT NULL,
  baseline_score numeric,
  candidate_score numeric,
  beats_baseline boolean NOT NULL DEFAULT false,
  drift_status text NOT NULL DEFAULT 'not_measured',
  drift_psi numeric,
  release_block_reason text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enable RLS across all Phase 18 ML tables
ALTER TABLE public.ml_consent_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_dataset_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_dataset_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_model_registry ENABLE ROW LEVEL SECURITY;

-- Consent policies: strictly owner-only
DROP POLICY IF EXISTS ml_consent_select_own ON public.ml_consent_preferences;
CREATE POLICY ml_consent_select_own ON public.ml_consent_preferences
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS ml_consent_insert_own ON public.ml_consent_preferences;
CREATE POLICY ml_consent_insert_own ON public.ml_consent_preferences
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS ml_consent_update_own ON public.ml_consent_preferences;
CREATE POLICY ml_consent_update_own ON public.ml_consent_preferences
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- Dataset version metadata: read-only to authenticated users
DROP POLICY IF EXISTS ml_dataset_versions_read_auth ON public.ml_dataset_versions;
CREATE POLICY ml_dataset_versions_read_auth ON public.ml_dataset_versions
  FOR SELECT TO authenticated
  USING (true);

-- Anonymized samples: owner can inspect count or delete own rows directly; cross-tenant reads blocked
DROP POLICY IF EXISTS ml_dataset_samples_select_own ON public.ml_dataset_samples;
CREATE POLICY ml_dataset_samples_select_own ON public.ml_dataset_samples
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = source_user_id);

DROP POLICY IF EXISTS ml_dataset_samples_delete_own ON public.ml_dataset_samples;
CREATE POLICY ml_dataset_samples_delete_own ON public.ml_dataset_samples
  FOR DELETE TO authenticated
  USING ((select auth.uid()) = source_user_id);

-- Model registry: read-only status metadata to authenticated users
DROP POLICY IF EXISTS ml_model_registry_read_auth ON public.ml_model_registry;
CREATE POLICY ml_model_registry_read_auth ON public.ml_model_registry
  FOR SELECT TO authenticated
  USING (true);

-- Seed initial dataset version and blocked model registry rows
INSERT INTO public.ml_dataset_versions (version, schema_hash, description, is_frozen)
VALUES (
  'ds-v1.0.0',
  'e3b0c44298fc1c149afbf4c8996fb924',
  'Initial anonymized structural telemetry, page structure, and finding resolution dataset (salted HMAC host hashes; URLs/HTML/PII stripped).',
  false
)
ON CONFLICT (version) DO NOTHING;

INSERT INTO public.ml_model_registry (
  model_key,
  status,
  kill_switch_engaged,
  min_hosts_required,
  min_samples_required,
  baseline_name,
  agreed_metric_name,
  beats_baseline,
  drift_status,
  release_block_reason
)
VALUES
  (
    'anomaly_detector',
    'not_released',
    true,
    150,
    1500,
    'Rolling Median + MAD Z-Score Baseline',
    'Macro-F1 >= 0.75 & FPR < 5% (Held-Out Sequences)',
    false,
    'not_measured',
    'Data Gate unmet: requires >= 150 consented real hosts and >= 1,500 completed audits.'
  ),
  (
    'content_clusterer',
    'not_released',
    true,
    1000,
    25000,
    'TF-IDF + Word-Count Heuristic Baseline',
    'ROC-AUC >= +0.05 & ARI >= 0.55 vs Lexical Baseline',
    false,
    'not_measured',
    'Data Gate unmet: requires >= 1,000 consented real hosts and >= 25,000 2xx pages.'
  ),
  (
    'priority_tuner',
    'not_released',
    true,
    150,
    2000,
    'Deterministic Severity x Blast-Radius Ranking',
    'NDCG@10 >= +0.05 on >= 50 Held-Out Domains',
    false,
    'not_measured',
    'Data Gate unmet: requires >= 2,000 consented resolution labels across >= 150 real domains.'
  )
ON CONFLICT (model_key) DO NOTHING;
