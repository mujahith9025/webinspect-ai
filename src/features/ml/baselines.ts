import {
  ML_FEATURE_THRESHOLDS,
  type MlModelKey,
  type MlRegistryModelRecord,
} from "./constants";

export interface AnomalyBaselineResult {
  status: "not_enough_data" | "ok";
  minRequired: number;
  observed: number;
  baselineName: string;
  predictions: Array<{
    index: number;
    score: number;
    rollingMedian: number;
    robustZ: number;
    isAnomaly: boolean;
    confidence: number;
    factors: string[];
  }>;
}

export interface PriorityBaselineItem {
  ruleId: string;
  severity: string;
  effort: string;
  pagesAffected: number;
  deterministicRankScore: number;
}

export interface ModelReleaseGateInput {
  modelKey: MlModelKey;
  realHostsCount: number;
  sampleCount: number;
  heldOutSitesCount: number;
  baselineScore: number | null;
  candidateScore: number | null;
  beatsBaseline: boolean;
  killSwitchEngaged: boolean;
  driftPsi: number | null;
}

export interface ModelReleaseDecision {
  allowed: boolean;
  blockReasons: string[];
}

const SEVERITY_WEIGHT: Record<string, number> = {
  critical: 40,
  high: 20,
  medium: 10,
  low: 4,
  info: 1,
};

const EFFORT_MULTIPLIER: Record<string, number> = {
  quick: 1.4,
  moderate: 1.0,
  substantial: 0.75,
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Simple held-out baseline for time-series health/metric anomaly detection:
 * Rolling median + Median Absolute Deviation (MAD) robust Z-score.
 * Returns `not_enough_data` cleanly whenever sequence length < 10.
 */
export function evaluateAnomalyBaseline(
  scores: number[],
  minRequired = 10
): AnomalyBaselineResult {
  const baselineName = ML_FEATURE_THRESHOLDS.anomaly_detector.baselineName;
  if (scores.length < minRequired) {
    return {
      status: "not_enough_data",
      minRequired,
      observed: scores.length,
      baselineName,
      predictions: [],
    };
  }

  const predictions = scores.map((score, index) => {
    const windowStart = Math.max(0, index - 5);
    const window = scores.slice(windowStart, index);
    if (window.length < 3) {
      return {
        index,
        score,
        rollingMedian: score,
        robustZ: 0,
        isAnomaly: false,
        confidence: 0.3,
        factors: ["Warm-up baseline window (< 3 prior points)"],
      };
    }

    const med = median(window);
    const deviations = window.map((v) => Math.abs(v - med));
    const mad = Math.max(1.5, median(deviations));
    const robustZ = Math.round(((score - med) / (1.4826 * mad)) * 100) / 100;
    const isAnomaly = robustZ <= -2.5;
    const confidence = Math.min(0.95, Math.max(0.4, Math.abs(robustZ) / 4));

    return {
      index,
      score,
      rollingMedian: Math.round(med * 10) / 10,
      robustZ,
      isAnomaly,
      confidence: Math.round(confidence * 100) / 100,
      factors: [
        `Score vs prior median: ${score} vs ${Math.round(med)} (robust z=${robustZ})`,
      ],
    };
  });

  return {
    status: "ok",
    minRequired,
    observed: scores.length,
    baselineName,
    predictions,
  };
}

/**
 * Deterministic Severity x Effort x Pages-Affected priority baseline.
 * Never alters underlying rule findings or Site Core scores.
 */
export function evaluatePriorityBaseline(
  items: Array<{
    ruleId: string;
    severity: string;
    effort: string;
    pagesAffected: number;
  }>
): PriorityBaselineItem[] {
  return items
    .map((item) => {
      const sev = SEVERITY_WEIGHT[item.severity] ?? 4;
      const eff = EFFORT_MULTIPLIER[item.effort] ?? 1.0;
      const rank = Math.round(sev * eff * Math.max(1, item.pagesAffected) * 10) / 10;
      return {
        ...item,
        deterministicRankScore: rank,
      };
    })
    .sort((a, b) => b.deterministicRankScore - a.deterministicRankScore);
}

/**
 * Enforces the Phase 18 DONE WHEN gate:
 * A candidate ML model cannot be released unless it clears ALL minimum data
 * counts, held-out evaluation sites, beats its simple baseline strictly on agreed
 * metrics, drift PSI <= 0.25, and the kill switch is disengaged.
 */
export function canReleaseCandidateModel(
  input: ModelReleaseGateInput
): ModelReleaseDecision {
  const spec = ML_FEATURE_THRESHOLDS[input.modelKey];
  const blockReasons: string[] = [];

  if (input.killSwitchEngaged) {
    blockReasons.push("Off switch (kill switch) is currently engaged.");
  }
  if (input.realHostsCount < spec.minRealHosts) {
    blockReasons.push(
      `Distinct real hosts below minimum (${input.realHostsCount}/${spec.minRealHosts}).`
    );
  }
  if (input.sampleCount < spec.minSamples) {
    blockReasons.push(
      `Consented samples below minimum (${input.sampleCount}/${spec.minSamples}).`
    );
  }
  if (input.heldOutSitesCount < spec.minHeldOutSites) {
    blockReasons.push(
      `Held-out evaluation sites below minimum (${input.heldOutSitesCount}/${spec.minHeldOutSites}).`
    );
  }
  if (
    input.baselineScore === null ||
    input.candidateScore === null ||
    input.candidateScore <= input.baselineScore ||
    !input.beatsBaseline
  ) {
    blockReasons.push(
      `Candidate model has not beaten baseline (${spec.baselineName}) on ${spec.agreedMetricName}.`
    );
  }
  if (input.driftPsi !== null && input.driftPsi > 0.25) {
    blockReasons.push(
      `Population Stability Index drift PSI (${input.driftPsi}) exceeds 0.25 safety limit.`
    );
  }

  return {
    allowed: blockReasons.length === 0,
    blockReasons,
  };
}

export function isModelPredictionServable(
  model: MlRegistryModelRecord,
  globalFlagEnabled: boolean
): boolean {
  if (!globalFlagEnabled) return false;
  if (model.killSwitchEngaged) return false;
  if (model.status !== "active") return false;
  if (!model.beatsBaseline) return false;
  if (!model.activeVersion) return false;
  return true;
}
