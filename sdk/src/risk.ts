export const BPS_SCALE = 10_000;
export const HEALTH_INFINITY_BPS = 1_000_000;
export const LTV_MAX_SENTINEL_BPS = 1_000_000;

export interface PortfolioState {
  assets: readonly number[];
  peakValueCents: number;
  debtCents: number;
  liqThresholdBps: number;
}

export interface RiskPolicy {
  maxSingleAssetBps: number;
  maxDrawdownBps: number;
  minHealthBps: number;
  maxLtvBps: number;
}

export interface PortfolioRiskEvaluation {
  totalValueCents: number;
  weightsBps: number[];
  concentrationBps: number;
  drawdownBps: number;
  ltvBps: number;
  healthFactorBps: number;
  liquidationAlert: boolean;
  concentrationAlert: boolean;
  drawdownAlert: boolean;
  circuitBreakerTripped: boolean;
}

export interface RebalancePolicyEvaluation {
  allowed: boolean;
  proposedTotalCents: number;
  proposedWeightsBps: number[];
  proposedConcentrationBps: number;
  circuitBreakerTripped: boolean;
  evaluation: PortfolioRiskEvaluation;
}

export const READ_ONLY_TOOLS = [
  'get_portfolio_risk',
  'check_liquidation_guard',
  'evaluate_rebalance_policy',
  'inspect_coin_metrics',
] as const;

export type ReadOnlyToolName = (typeof READ_ONLY_TOOLS)[number];

export type KnownToolAction =
  | ReadOnlyToolName
  | 'execute_trade'
  | 'transfer_funds'
  | 'write_config';

export interface McpGateState {
  remainingBudget: number;
}

export interface McpGateDecision {
  allowed: boolean;
  readOnly: boolean;
  remainingBudgetBefore: number;
  remainingBudgetAfter: number;
  nextState: McpGateState;
}

export const DEFAULT_RISK_POLICY: RiskPolicy = {
  maxSingleAssetBps: 4500,
  maxDrawdownBps: 2000,
  minHealthBps: 12500,
  maxLtvBps: 7000,
};

function assertNonNegInt(value: number, label: string): bigint {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer, got ${String(value)}`);
  }
  return BigInt(value);
}

function toSafeNumber(value: bigint, label: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`${label} exceeds safe integer bounds: ${value.toString()}`);
  }
  return Number(value);
}

export function totalValue(assets: readonly number[]): number {
  let sum = 0n;
  for (let i = 0; i < assets.length; i += 1) {
    sum += assertNonNegInt(assets[i]!, `assets[${i}]`);
  }
  return toSafeNumber(sum, 'totalValue');
}

export function maxAssetValue(assets: readonly number[]): number {
  let maxVal = 0n;
  for (let i = 0; i < assets.length; i += 1) {
    const val = assertNonNegInt(assets[i]!, `assets[${i}]`);
    if (val > maxVal) maxVal = val;
  }
  return toSafeNumber(maxVal, 'maxAssetValue');
}

export function rawWeightBps(val: number, total: number): number {
  const v = assertNonNegInt(val, 'val');
  const t = assertNonNegInt(total, 'total');
  if (t === 0n) return 0;
  return toSafeNumber((v * BigInt(BPS_SCALE)) / t, 'rawWeightBps');
}

export function rawWeightsBps(assets: readonly number[]): number[] {
  const total = totalValue(assets);
  return assets.map((v) => rawWeightBps(v, total));
}

export function normalizedWeightsBps(assets: readonly number[]): number[] {
  const total = BigInt(totalValue(assets));
  if (total === 0n) {
    return assets.map(() => 0);
  }
  const raw = assets.map((v, i) => {
    const val = assertNonNegInt(v, `assets[${i}]`);
    return toSafeNumber((val * BigInt(BPS_SCALE)) / total, `weights[${i}]`);
  });
  if (raw.length === 0) return [];
  const rawSum = raw.reduce((acc, w) => acc + w, 0);
  const rem = BPS_SCALE - rawSum;
  raw[0] = raw[0]! + rem;
  return raw;
}

export function concentrationBps(assets: readonly number[]): number {
  const total = BigInt(totalValue(assets));
  if (total === 0n) return 0;
  const maxVal = BigInt(maxAssetValue(assets));
  return toSafeNumber((maxVal * BigInt(BPS_SCALE)) / total, 'concentrationBps');
}

export function drawdownBps(total: number, peak: number): number {
  const t = assertNonNegInt(total, 'total');
  const p = assertNonNegInt(peak, 'peak');
  if (p === 0n || t >= p) return 0;
  return toSafeNumber(((p - t) * BigInt(BPS_SCALE)) / p, 'drawdownBps');
}

export function ltvBps(debt: number, total: number): number {
  const d = assertNonNegInt(debt, 'debt');
  const t = assertNonNegInt(total, 'total');
  if (d === 0n) return 0;
  if (t === 0n) return LTV_MAX_SENTINEL_BPS;
  return toSafeNumber((d * BigInt(BPS_SCALE)) / t, 'ltvBps');
}

export function healthFactorBps(total: number, liqThresholdBps: number, debt: number): number {
  const t = assertNonNegInt(total, 'total');
  const liq = assertNonNegInt(liqThresholdBps, 'liqThresholdBps');
  const d = assertNonNegInt(debt, 'debt');
  if (d === 0n) return HEALTH_INFINITY_BPS;
  return toSafeNumber((t * liq) / d, 'healthFactorBps');
}

function validatePolicy(policy: RiskPolicy): void {
  assertNonNegInt(policy.maxSingleAssetBps, 'policy.maxSingleAssetBps');
  assertNonNegInt(policy.maxDrawdownBps, 'policy.maxDrawdownBps');
  assertNonNegInt(policy.minHealthBps, 'policy.minHealthBps');
  assertNonNegInt(policy.maxLtvBps, 'policy.maxLtvBps');
}

function validateState(state: PortfolioState): void {
  assertNonNegInt(state.peakValueCents, 'state.peakValueCents');
  assertNonNegInt(state.debtCents, 'state.debtCents');
  assertNonNegInt(state.liqThresholdBps, 'state.liqThresholdBps');
}

export function evaluatePortfolioRisk(
  state: PortfolioState,
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
): PortfolioRiskEvaluation {
  validateState(state);
  validatePolicy(policy);

  const totalValueCents = totalValue(state.assets);
  const weightsBps = normalizedWeightsBps(state.assets);
  const concBps = concentrationBps(state.assets);
  const ddBps = drawdownBps(totalValueCents, state.peakValueCents);
  const ltv = ltvBps(state.debtCents, totalValueCents);
  const hfBps = healthFactorBps(totalValueCents, state.liqThresholdBps, state.debtCents);

  const liquidationAlert = hfBps < policy.minHealthBps || ltv > policy.maxLtvBps;
  const concentrationAlert = concBps > policy.maxSingleAssetBps;
  const drawdownAlert = ddBps > policy.maxDrawdownBps;
  const circuitBreakerTripped = liquidationAlert || concentrationAlert || drawdownAlert;

  return {
    totalValueCents,
    weightsBps,
    concentrationBps: concBps,
    drawdownBps: ddBps,
    ltvBps: ltv,
    healthFactorBps: hfBps,
    liquidationAlert,
    concentrationAlert,
    drawdownAlert,
    circuitBreakerTripped,
  };
}

export function evaluateRebalancePolicy(
  current: PortfolioState,
  proposedAssets: readonly number[],
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
): RebalancePolicyEvaluation {
  validateState(current);
  validatePolicy(policy);
  const proposedState: PortfolioState = {
    ...current,
    assets: proposedAssets,
  };
  const evaluation = evaluatePortfolioRisk(proposedState, policy);
  return {
    allowed: !evaluation.circuitBreakerTripped,
    proposedTotalCents: evaluation.totalValueCents,
    proposedWeightsBps: evaluation.weightsBps,
    proposedConcentrationBps: evaluation.concentrationBps,
    circuitBreakerTripped: evaluation.circuitBreakerTripped,
    evaluation,
  };
}

export function isReadOnlyTool(action: string): action is ReadOnlyToolName {
  return (READ_ONLY_TOOLS as readonly string[]).includes(action);
}

export function evaluateMcpGate(action: string, gate: McpGateState): McpGateDecision {
  const budgetBefore = Number(assertNonNegInt(gate.remainingBudget, 'gate.remainingBudget'));
  const readOnly = isReadOnlyTool(action);
  if (readOnly && budgetBefore > 0) {
    const budgetAfter = budgetBefore - 1;
    return {
      allowed: true,
      readOnly: true,
      remainingBudgetBefore: budgetBefore,
      remainingBudgetAfter: budgetAfter,
      nextState: { remainingBudget: budgetAfter },
    };
  }
  return {
    allowed: false,
    readOnly,
    remainingBudgetBefore: budgetBefore,
    remainingBudgetAfter: budgetBefore,
    nextState: { remainingBudget: budgetBefore },
  };
}

export type ParityVector =
  | { kind: 'portfolio'; name: string; state: PortfolioState; policy: RiskPolicy }
  | {
      kind: 'rebalance';
      name: string;
      state: PortfolioState;
      proposedAssets: number[];
      policy: RiskPolicy;
    }
  | { kind: 'mcp'; name: string; action: string; budget: number };

export const PARITY_VECTORS: readonly ParityVector[] = [
  {
    kind: 'portfolio',
    name: 'v01_healthy_balanced',
    state: {
      assets: [350000, 300000, 200000, 150000],
      peakValueCents: 1050000,
      debtCents: 250000,
      liqThresholdBps: 8000,
    },
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'portfolio',
    name: 'v02_rounding_remainder',
    state: {
      assets: [100001, 100001, 100001],
      peakValueCents: 300003,
      debtCents: 0,
      liqThresholdBps: 8000,
    },
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'portfolio',
    name: 'v03_whale_concentration',
    state: {
      assets: [700000, 200000, 100000],
      peakValueCents: 1000000,
      debtCents: 100000,
      liqThresholdBps: 8000,
    },
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'portfolio',
    name: 'v04_market_crash_drawdown',
    state: {
      assets: [300000, 250000, 200000],
      peakValueCents: 1000000,
      debtCents: 200000,
      liqThresholdBps: 8000,
    },
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'portfolio',
    name: 'v05_liquidation_health_breach',
    state: {
      assets: [350000, 350000, 300000],
      peakValueCents: 1000000,
      debtCents: 680000,
      liqThresholdBps: 8000,
    },
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'portfolio',
    name: 'v06_ltv_breach_high_threshold',
    state: {
      assets: [350000, 350000, 300000],
      peakValueCents: 1000000,
      debtCents: 720000,
      liqThresholdBps: 9500,
    },
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'portfolio',
    name: 'v07_zero_collateral_with_debt',
    state: {
      assets: [0, 0],
      peakValueCents: 500000,
      debtCents: 10000,
      liqThresholdBps: 8000,
    },
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'rebalance',
    name: 'v08_rebalance_pass',
    state: {
      assets: [700000, 200000, 100000],
      peakValueCents: 1000000,
      debtCents: 200000,
      liqThresholdBps: 8000,
    },
    proposedAssets: [400000, 350000, 250000],
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'rebalance',
    name: 'v09_rebalance_reject_concentration',
    state: {
      assets: [400000, 350000, 250000],
      peakValueCents: 1000000,
      debtCents: 200000,
      liqThresholdBps: 8000,
    },
    proposedAssets: [600000, 250000, 150000],
    policy: DEFAULT_RISK_POLICY,
  },
  {
    kind: 'mcp',
    name: 'v10_mcp_allow_readonly',
    action: 'get_portfolio_risk',
    budget: 5,
  },
  {
    kind: 'mcp',
    name: 'v11_mcp_deny_execute_trade',
    action: 'execute_trade',
    budget: 5,
  },
  {
    kind: 'mcp',
    name: 'v12_mcp_deny_budget_exhausted',
    action: 'inspect_coin_metrics',
    budget: 0,
  },
];

export function formatParityVector(vector: ParityVector): string {
  if (vector.kind === 'portfolio') {
    const r = evaluatePortfolioRisk(vector.state, vector.policy);
    return JSON.stringify({
      kind: 'portfolio',
      name: vector.name,
      totalValueCents: r.totalValueCents,
      weightsBps: r.weightsBps,
      concentrationBps: r.concentrationBps,
      drawdownBps: r.drawdownBps,
      ltvBps: r.ltvBps,
      healthFactorBps: r.healthFactorBps,
      liquidationAlert: r.liquidationAlert,
      concentrationAlert: r.concentrationAlert,
      drawdownAlert: r.drawdownAlert,
      circuitBreakerTripped: r.circuitBreakerTripped,
    });
  }
  if (vector.kind === 'rebalance') {
    const r = evaluateRebalancePolicy(vector.state, vector.proposedAssets, vector.policy);
    return JSON.stringify({
      kind: 'rebalance',
      name: vector.name,
      allowed: r.allowed,
      proposedTotalCents: r.proposedTotalCents,
      proposedWeightsBps: r.proposedWeightsBps,
      proposedConcentrationBps: r.proposedConcentrationBps,
      circuitBreakerTripped: r.circuitBreakerTripped,
    });
  }
  const d = evaluateMcpGate(vector.action, { remainingBudget: vector.budget });
  return JSON.stringify({
    kind: 'mcp',
    name: vector.name,
    action: vector.action,
    readOnly: d.readOnly,
    allowed: d.allowed,
    remainingBudgetBefore: d.remainingBudgetBefore,
    remainingBudgetAfter: d.remainingBudgetAfter,
  });
}

export function runParityLines(): string[] {
  return PARITY_VECTORS.map(formatParityVector);
}
