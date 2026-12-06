export type MlModelKey = "anomaly_detector" | "content_clusterer" | "priority_tuner";

export type MlSampleKind = "audit_telemetry" | "page_structure" | "finding_feedback";

export type MlModelReleaseStatus =
  "not_released" | "candidate" | "active" | "rolled_back" | "disabled";

export const ML_CONSENT_VERSION = "ml-consent-v1" as const;
export const ML_DATASET_VERSION = "ds-v1.0.0" as const;
export const ML_DATASET_SCHEMA_HASH = "e3b0c44298fc1c149afbf4c8996fb924" as const;

export interface MlFeatureThresholdSpec {
  modelKey: MlModelKey;
  label: string;
  sampleKind: MlSampleKind;
  minRealHosts: number;
  minSamples: number;
  minPerSiteMinimum?: number;
  minDistinctRulesWithBalancedLabels?: number;
  minHeldOutSites: number;
  baselineName: string;
  agreedMetricName: string;
  summary: string;
}

export const ML_FEATURE_THRESHOLDS: Record<MlModelKey, MlFeatureThresholdSpec> = {
  anomaly_detector: {
    modelKey: "anomaly_detector",
    label: "Score & Metric Anomaly Detection",
    sampleKind: "audit_telemetry",
    minRealHosts: 150,
    minSamples: 1500,
    minPerSiteMinimum: 10,
    minHeldOutSites: 50,
    baselineName: "Rolling Median + MAD Z-Score Baseline",
    agreedMetricName: "Macro-F1 >= 0.75 & FPR < 5% (Held-Out Sequences)",
    summary:
      "Detects anomalous health score or CWV shifts on recurring hosts using dashed confidence bands separate from measured scores.",
  },
  content_clusterer: {
    modelKey: "content_clusterer",
    label: "Content Quality & Similar-Page Clustering",
    sampleKind: "page_structure",
    minRealHosts: 1000,
    minSamples: 25000,
    minPerSiteMinimum: 25,
    minHeldOutSites: 100,
    baselineName: "TF-IDF + Word-Count Heuristic Baseline",
    agreedMetricName: "ROC-AUC >= +0.05 & ARI >= 0.55 vs Lexical Baseline",
    summary:
      "Groups structurally similar pages and surfaces quality outliers from anonymized structural telemetry (zero raw HTML stored).",
  },
  priority_tuner: {
    modelKey: "priority_tuner",
    label: "Feedback-Tuned Fix Priority (Separate Column)",
    sampleKind: "finding_feedback",
    minRealHosts: 150,
    minSamples: 2000,
    minDistinctRulesWithBalancedLabels: 25,
    minHeldOutSites: 50,
    baselineName: "Deterministic Severity x Blast-Radius Ranking",
    agreedMetricName: "NDCG@10 >= +0.05 on >= 50 Held-Out Domains",
    summary:
      "Proposes optional priority adjustments from consented resolved/ignored outcomes; displayed separately from deterministic rule severity.",
  },
};

export interface MlConsentState {
  optedIn: boolean;
  consentVersion: string;
  consentedAt: string | null;
  optedOutAt: string | null;
  purgedAt: string | null;
  userSampleCount: number;
}

export interface MlThresholdProgress {
  modelKey: MlModelKey;
  label: string;
  sampleKind: MlSampleKind;
  currentRealHosts: number;
  minRealHosts: number;
  currentSamples: number;
  minSamples: number;
  currentCwvMeasuredSamples: number;
  excludedSyntheticSamples: number;
  gateMet: boolean;
  percentComplete: number;
  baselineName: string;
  agreedMetricName: string;
}

export interface MlRegistryModelRecord {
  modelKey: MlModelKey;
  activeVersion: string | null;
  previousVersion: string | null;
  status: MlModelReleaseStatus;
  killSwitchEngaged: boolean;
  minHostsRequired: number;
  minSamplesRequired: number;
  baselineName: string;
  agreedMetricName: string;
  baselineScore: number | null;
  candidateScore: number | null;
  beatsBaseline: boolean;
  driftStatus: string;
  driftPsi: number | null;
  releaseBlockReason: string;
  updatedAt: string;
}

export interface MlDataReadinessSnapshot {
  flagEnabled: boolean;
  dataGatePassed: boolean;
  datasetVersion: string;
  schemaHash: string;
  consent: MlConsentState;
  biasReport: {
    optedInUsersCount: number;
    realHostsCount: number;
    excludedSyntheticSamplesCount: number;
    cwvMeasuredAuditSamplesCount: number;
    cwvCoverageRatio: number;
    feedbackPositiveCount: number;
    feedbackNegativeCount: number;
  };
  features: MlThresholdProgress[];
  models: MlRegistryModelRecord[];
}
