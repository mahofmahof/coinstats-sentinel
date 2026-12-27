import { CoinStatsClient, createOfflineCoinStatsClient } from './coinstats.js';
import {
  DEFAULT_RISK_POLICY,
  evaluateMcpGate,
  evaluatePortfolioRisk,
  evaluateRebalancePolicy,
  type McpGateState,
  type PortfolioState,
  type RiskPolicy,
} from './risk.js';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  readOnlyHint: boolean;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: readonly McpToolDescriptor[] = [
  {
    name: 'get_portfolio_risk',
    description:
      'Evaluate deterministic portfolio weights (10,000 bps conservation), concentration, drawdown, LTV, health factor, and circuit-breaker status.',
    readOnlyHint: true,
    inputSchema: {
      type: 'object',
      required: ['state'],
      properties: {
        state: {
          type: 'object',
          required: ['assets', 'peakValueCents', 'debtCents', 'liqThresholdBps'],
          properties: {
            assets: { type: 'array', items: { type: 'integer', minimum: 0 } },
            peakValueCents: { type: 'integer', minimum: 0 },
            debtCents: { type: 'integer', minimum: 0 },
            liqThresholdBps: { type: 'integer', minimum: 0 },
          },
        },
        policy: {
          type: 'object',
          properties: {
            maxSingleAssetBps: { type: 'integer', minimum: 0 },
            maxDrawdownBps: { type: 'integer', minimum: 0 },
            minHealthBps: { type: 'integer', minimum: 0 },
            maxLtvBps: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
  },
  {
    name: 'check_liquidation_guard',
    description:
      'Check fail-closed liquidation health factor and LTV bounds against policy thresholds.',
    readOnlyHint: true,
    inputSchema: {
      type: 'object',
      required: ['assets', 'debtCents', 'liqThresholdBps'],
      properties: {
        assets: { type: 'array', items: { type: 'integer', minimum: 0 } },
        debtCents: { type: 'integer', minimum: 0 },
        liqThresholdBps: { type: 'integer', minimum: 0 },
        minHealthBps: { type: 'integer', minimum: 0 },
        maxLtvBps: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'evaluate_rebalance_policy',
    description:
      'Verify whether a proposed asset allocation satisfies all concentration, drawdown, and liquidation invariants before any execution.',
    readOnlyHint: true,
    inputSchema: {
      type: 'object',
      required: ['currentState', 'proposedAssets'],
      properties: {
        currentState: { type: 'object' },
        proposedAssets: { type: 'array', items: { type: 'integer', minimum: 0 } },
        policy: { type: 'object' },
      },
    },
  },
  {
    name: 'inspect_coin_metrics',
    description:
      'Inspect normalized CoinStats market metrics for a coin symbol using configured offline fixtures or opt-in API client.',
    readOnlyHint: true,
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
  },
];

export interface SentinelMcpServerOptions {
  initialBudget?: number;
  defaultPolicy?: RiskPolicy;
  coinStatsClient?: CoinStatsClient;
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

function parsePortfolioState(raw: unknown): PortfolioState {
  const obj = asObject(raw, 'state');
  if (!Array.isArray(obj.assets)) {
    throw new Error('state.assets must be an array of non-negative integers');
  }
  return {
    assets: obj.assets as number[],
    peakValueCents: Number(obj.peakValueCents),
    debtCents: Number(obj.debtCents),
    liqThresholdBps: Number(obj.liqThresholdBps),
  };
}

function parsePolicy(raw: unknown, fallback: RiskPolicy): RiskPolicy {
  if (raw === undefined) return fallback;
  const obj = asObject(raw, 'policy');
  return {
    maxSingleAssetBps:
      obj.maxSingleAssetBps !== undefined ? Number(obj.maxSingleAssetBps) : fallback.maxSingleAssetBps,
    maxDrawdownBps:
      obj.maxDrawdownBps !== undefined ? Number(obj.maxDrawdownBps) : fallback.maxDrawdownBps,
    minHealthBps: obj.minHealthBps !== undefined ? Number(obj.minHealthBps) : fallback.minHealthBps,
    maxLtvBps: obj.maxLtvBps !== undefined ? Number(obj.maxLtvBps) : fallback.maxLtvBps,
  };
}

export class SentinelMcpServer {
  private gateState: McpGateState;
  private readonly defaultPolicy: RiskPolicy;
  private readonly coinStatsClient: CoinStatsClient;

  constructor(options: SentinelMcpServerOptions = {}) {
    this.gateState = { remainingBudget: options.initialBudget ?? 100 };
    this.defaultPolicy = options.defaultPolicy ?? DEFAULT_RISK_POLICY;
    this.coinStatsClient = options.coinStatsClient ?? createOfflineCoinStatsClient();
  }

  getRemainingBudget(): number {
    return this.gateState.remainingBudget;
  }

  resetBudget(budget: number): void {
    if (!Number.isSafeInteger(budget) || budget < 0) {
      throw new RangeError(`budget must be a non-negative integer, got ${String(budget)}`);
    }
    this.gateState = { remainingBudget: budget };
  }

  async handleRawJson(rawLine: string): Promise<JsonRpcResponse | null> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON' },
      };
    }
    return this.handleMessage(parsed);
  }

  async handleMessage(message: unknown): Promise<JsonRpcResponse | null> {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }

    const req = message as Partial<JsonRpcRequest>;
    const hasId = 'id' in req && req.id !== undefined;
    const id = hasId ? (req.id ?? null) : null;

    if (req.jsonrpc !== '2.0' || typeof req.method !== 'string' || req.method.length === 0) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid Request: expected JSON-RPC 2.0 method' },
      };
    }

    if (req.method === 'notifications/initialized') {
      return null;
    }

    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'coinstats-sentinel',
            version: '1.0.0',
          },
        },
      };
    }

    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (req.method === 'tools/call') {
      const params = req.params;
      if (!params || typeof params !== 'object' || Array.isArray(params) || typeof params.name !== 'string') {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: tools/call requires params.name' },
        };
      }

      const toolName = params.name;
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const decision = evaluateMcpGate(toolName, this.gateState);
      this.gateState = decision.nextState;

      if (!decision.allowed) {
        const reason = !decision.readOnly ? 'POLICY_DENIED' : 'RATE_LIMIT_EXHAUSTED';
        const denialPayload = {
          allowed: false,
          reason,
          tool: toolName,
          readOnly: decision.readOnly,
          remainingBudget: decision.remainingBudgetAfter,
        };
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify(denialPayload) }],
          },
        };
      }

      try {
        const output = await this.executeReadOnlyTool(toolName, args);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: false,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  allowed: true,
                  tool: toolName,
                  remainingBudget: decision.remainingBudgetAfter,
                  data: output,
                }),
              },
            ],
          },
        };
      } catch (err) {
        const messageText = err instanceof Error ? err.message : String(err);
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Invalid tool arguments: ${messageText}` },
        };
      }
    }

    if (!hasId) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  }

  private async executeReadOnlyTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
    if (toolName === 'get_portfolio_risk') {
      const state = parsePortfolioState(args.state);
      const policy = parsePolicy(args.policy, this.defaultPolicy);
      return evaluatePortfolioRisk(state, policy);
    }

    if (toolName === 'check_liquidation_guard') {
      if (!Array.isArray(args.assets)) {
        throw new Error('assets must be an array');
      }
      const state: PortfolioState = {
        assets: args.assets as number[],
        peakValueCents: Number(args.peakValueCents ?? 0),
        debtCents: Number(args.debtCents),
        liqThresholdBps: Number(args.liqThresholdBps),
      };
      const policy = parsePolicy(
        {
          minHealthBps: args.minHealthBps ?? this.defaultPolicy.minHealthBps,
          maxLtvBps: args.maxLtvBps ?? this.defaultPolicy.maxLtvBps,
        },
        this.defaultPolicy,
      );
      const evaluation = evaluatePortfolioRisk(state, policy);
      return {
        totalValueCents: evaluation.totalValueCents,
        healthFactorBps: evaluation.healthFactorBps,
        ltvBps: evaluation.ltvBps,
        liquidationAlert: evaluation.liquidationAlert,
      };
    }

    if (toolName === 'evaluate_rebalance_policy') {
      const currentState = parsePortfolioState(args.currentState);
      if (!Array.isArray(args.proposedAssets)) {
        throw new Error('proposedAssets must be an array');
      }
      const policy = parsePolicy(args.policy, this.defaultPolicy);
      return evaluateRebalancePolicy(currentState, args.proposedAssets as number[], policy);
    }

    if (toolName === 'inspect_coin_metrics') {
      const limit = args.limit !== undefined ? Number(args.limit) : 10;
      const coins = await this.coinStatsClient.getCoins({ limit });
      const symbol = typeof args.symbol === 'string' ? args.symbol.trim().toUpperCase() : '';
      const filtered = symbol ? coins.filter((c) => c.symbol.toUpperCase() === symbol) : coins;
      return {
        source: this.coinStatsClient.isOffline() ? 'offline-fixture' : 'coinstats-openapi-v1',
        count: filtered.length,
        coins: filtered,
      };
    }

    throw new Error(`Unsupported tool: ${toolName}`);
  }
}
