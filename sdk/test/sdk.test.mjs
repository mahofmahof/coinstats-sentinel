import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import {
  BPS_SCALE,
  CoinStatsApiError,
  CoinStatsClient,
  DEFAULT_RISK_POLICY,
  HEALTH_INFINITY_BPS,
  LTV_MAX_SENTINEL_BPS,
  OFFLINE_FIXTURES,
  PARITY_VECTORS,
  SentinelMcpServer,
  buildPortfolioFromBalances,
  concentrationBps,
  createOfflineCoinStatsClient,
  drawdownBps,
  evaluateMcpGate,
  evaluatePortfolioRisk,
  evaluateRebalancePolicy,
  healthFactorBps,
  isReadOnlyTool,
  ltvBps,
  normalizedWeightsBps,
  runParityLines,
  totalValue,
} from '../dist/index.js';
import { attachMcpStdio } from '../dist/mcp.js';

test('01. totalValue sums non-negative asset balances', () => {
  assert.equal(totalValue([350_000, 300_000, 200_000, 150_000]), 1_000_000);
  assert.equal(totalValue([]), 0);
});

test('02. normalizedWeightsBps preserves 10,000 bps conservation across remainders', () => {
  const weights = normalizedWeightsBps([100_001, 100_001, 100_001]);
  assert.deepEqual(weights, [3334, 3333, 3333]);
  assert.equal(weights.reduce((a, b) => a + b, 0), BPS_SCALE);
});

test('03. normalizedWeightsBps returns zeros for zero-value portfolio', () => {
  assert.deepEqual(normalizedWeightsBps([0, 0, 0]), [0, 0, 0]);
});

test('04. input validation rejects negative, float, and NaN inputs fail-closed', () => {
  assert.throws(() => totalValue([-1]), RangeError);
  assert.throws(() => totalValue([12.5]), RangeError);
  assert.throws(() => drawdownBps(Number.NaN, 100), RangeError);
});

test('05. healthFactorBps decreases monotonically as debt increases', () => {
  const hfLowDebt = healthFactorBps(1_000_000, 8000, 200_000);
  const hfHighDebt = healthFactorBps(1_000_000, 8000, 500_000);
  assert.ok(hfHighDebt <= hfLowDebt);
  assert.equal(hfLowDebt, 40_000);
  assert.equal(hfHighDebt, 16_000);
});

test('06. healthFactorBps increases monotonically as collateral increases', () => {
  const hfLow = healthFactorBps(500_000, 8000, 200_000);
  const hfHigh = healthFactorBps(900_000, 8000, 200_000);
  assert.ok(hfLow <= hfHigh);
});

test('07. healthFactorBps returns HEALTH_INFINITY_BPS sentinel when debt is zero', () => {
  assert.equal(healthFactorBps(500_000, 8000, 0), HEALTH_INFINITY_BPS);
});

test('08. ltvBps increases monotonically with debt and fails closed on zero collateral', () => {
  assert.ok(ltvBps(100_000, 1_000_000) <= ltvBps(400_000, 1_000_000));
  assert.equal(ltvBps(0, 0), 0);
  assert.equal(ltvBps(10_000, 0), LTV_MAX_SENTINEL_BPS);
});

test('09. zero collateral with positive debt triggers fail-closed liquidation alert', () => {
  const res = evaluatePortfolioRisk(
    { assets: [0, 0], peakValueCents: 500_000, debtCents: 10_000, liqThresholdBps: 8000 },
    DEFAULT_RISK_POLICY,
  );
  assert.equal(res.liquidationAlert, true);
  assert.equal(res.circuitBreakerTripped, true);
});

test('10. single-asset concentration breach triggers concentrationAlert and circuit breaker', () => {
  assert.equal(concentrationBps([700_000, 200_000, 100_000]), 7000);
  const res = evaluatePortfolioRisk(
    { assets: [700_000, 200_000, 100_000], peakValueCents: 1_000_000, debtCents: 100_000, liqThresholdBps: 8000 },
    DEFAULT_RISK_POLICY,
  );
  assert.equal(res.concentrationAlert, true);
  assert.equal(res.circuitBreakerTripped, true);
});

test('11. peak drawdown breach triggers drawdownAlert and circuit breaker', () => {
  assert.equal(drawdownBps(750_000, 1_000_000), 2500);
  const res = evaluatePortfolioRisk(
    { assets: [300_000, 250_000, 200_000], peakValueCents: 1_000_000, debtCents: 200_000, liqThresholdBps: 8000 },
    DEFAULT_RISK_POLICY,
  );
  assert.equal(res.drawdownAlert, true);
  assert.equal(res.circuitBreakerTripped, true);
});

test('12. evaluateRebalancePolicy allows compliant rebalance and blocks breaching rebalance', () => {
  const current = {
    assets: [700_000, 200_000, 100_000],
    peakValueCents: 1_000_000,
    debtCents: 200_000,
    liqThresholdBps: 8000,
  };
  const pass = evaluateRebalancePolicy(current, [400_000, 350_000, 250_000], DEFAULT_RISK_POLICY);
  assert.equal(pass.allowed, true);
  assert.equal(pass.circuitBreakerTripped, false);

  const reject = evaluateRebalancePolicy(current, [600_000, 250_000, 150_000], DEFAULT_RISK_POLICY);
  assert.equal(reject.allowed, false);
  assert.equal(reject.circuitBreakerTripped, true);
});

test('13. parity vectors produce 12 deterministic JSON lines', () => {
  const lines = runParityLines();
  assert.equal(PARITY_VECTORS.length, 12);
  assert.equal(lines.length, 12);
  for (const line of lines) {
    assert.doesNotThrow(() => JSON.parse(line));
  }
});

test('14. evaluateMcpGate enforces read-only allowlist and preserves budget on denial', () => {
  assert.equal(isReadOnlyTool('get_portfolio_risk'), true);
  assert.equal(isReadOnlyTool('execute_trade'), false);

  const denied = evaluateMcpGate('execute_trade', { remainingBudget: 5 });
  assert.equal(denied.allowed, false);
  assert.equal(denied.readOnly, false);
  assert.equal(denied.remainingBudgetAfter, 5);

  const allowed = evaluateMcpGate('get_portfolio_risk', { remainingBudget: 5 });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.remainingBudgetAfter, 4);
});

test('15. evaluateMcpGate fails closed when rate-limit budget is exhausted', () => {
  const exhausted = evaluateMcpGate('inspect_coin_metrics', { remainingBudget: 0 });
  assert.equal(exhausted.allowed, false);
  assert.equal(exhausted.remainingBudgetAfter, 0);
});

test('16. CoinStats offline client returns deterministic fixture data across all 5 endpoints', async () => {
  const client = createOfflineCoinStatsClient();
  const coins = await client.getCoins({ limit: 3 });
  assert.equal(coins.length, 3);
  assert.equal(coins[0].symbol, 'BTC');

  const balances = await client.getWalletBalance({ address: '0x0000000000000000000000000000000000000001' });
  assert.equal(balances.length, OFFLINE_FIXTURES.walletBalance.length);

  const txs = await client.getWalletTransactions({ address: '0x0000000000000000000000000000000000000001', limit: 1 });
  assert.equal(txs.length, 1);

  const markets = await client.getMarkets();
  assert.equal(markets.btcDominance, OFFLINE_FIXTURES.markets.btcDominance);

  const fiats = await client.getFiats();
  assert.equal(fiats.length, OFFLINE_FIXTURES.fiats.length);
});

test('17. buildPortfolioFromBalances converts CoinStats balances into PortfolioState cents', () => {
  const snap = buildPortfolioFromBalances(OFFLINE_FIXTURES.walletBalance, { debtCents: 150_000 });
  assert.deepEqual(snap.symbols, ['BTC', 'ETH', 'SOL', 'USDC']);
  assert.equal(snap.state.assets.length, 4);
  assert.equal(snap.state.debtCents, 150_000);
  const evalRes = evaluatePortfolioRisk(snap.state, DEFAULT_RISK_POLICY);
  assert.equal(evalRes.weightsBps.reduce((a, b) => a + b, 0), BPS_SCALE);
});

test('18. CoinStats client sends X-API-KEY header and parses mocked OpenAPI v1 responses', async () => {
  const seenRequests = [];
  const mockFetch = async (url, init) => {
    seenRequests.push({ url, headers: init?.headers });
    if (url.includes('/coins')) {
      return new Response(JSON.stringify({ result: [{ id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', rank: 1, price: 95000, priceChange1h: 0, priceChange1d: 1, priceChange1w: 2, marketCap: 100, volume: 10 }] }), { status: 200 });
    }
    if (url.includes('/wallet/balance')) {
      return new Response(JSON.stringify([{ coinId: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', amount: 1, price: 95000, chain: 'bitcoin' }]), { status: 200 });
    }
    if (url.includes('/wallet/transactions')) {
      return new Response(JSON.stringify({ result: [{ id: '1', hash: '0xabc', type: 'deposit', symbol: 'BTC', amount: 1, usdValue: 95000, timestamp: '2026-12-27T00:00:00Z' }] }), { status: 200 });
    }
    if (url.includes('/markets')) {
      return new Response(JSON.stringify({ marketCap: 3e12, volume: 1e11, btcDominance: 56, marketCapChange24h: 1.2 }), { status: 200 });
    }
    return new Response(JSON.stringify([{ name: 'USD', rate: 1, symbol: '$' }]), { status: 200 });
  };

  const client = new CoinStatsClient({ apiKey: 'test-only-dummy-key', fetchImpl: mockFetch });
  const coins = await client.getCoins({ limit: 5, currency: 'USD' });
  assert.equal(coins[0].price, 95000);
  await client.getWalletBalance({ address: '0x1234', connectionId: 'ethereum' });
  await client.getWalletTransactions({ address: '0x1234', limit: 2 });
  const markets = await client.getMarkets();
  assert.equal(markets.btcDominance, 56);
  const fiats = await client.getFiats();
  assert.equal(fiats[0].name, 'USD');

  assert.equal(seenRequests.length, 5);
  for (const req of seenRequests) {
    assert.equal(req.headers['X-API-KEY'], 'test-only-dummy-key');
    assert.ok(req.url.startsWith('https://openapiv1.coinstats.app/'));
  }
});

test('19. CoinStats client throws CoinStatsApiError on non-2xx HTTP status', async () => {
  const client = new CoinStatsClient({
    apiKey: 'dummy',
    fetchImpl: async () => new Response('unauthorized', { status: 401 }),
  });
  await assert.rejects(
    () => client.getMarkets(),
    (err) => err instanceof CoinStatsApiError && err.status === 401 && err.endpoint === '/markets',
  );
});

test('20. MCP server handles initialize, ping, and notifications/initialized', async () => {
  const server = new SentinelMcpServer({ initialBudget: 10 });
  const initRes = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.equal(initRes.id, 1);
  assert.equal(initRes.result.serverInfo.name, 'coinstats-sentinel');

  const notifRes = await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notifRes, null);

  const pingRes = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(pingRes.result, {});
});

test('21. MCP tools/list exposes all 4 read-only Sentinel tools', async () => {
  const server = new SentinelMcpServer();
  const res = await server.handleMessage({ jsonrpc: '2.0', id: 'list-1', method: 'tools/list' });
  const names = res.result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    'get_portfolio_risk',
    'check_liquidation_guard',
    'evaluate_rebalance_policy',
    'inspect_coin_metrics',
  ]);
  for (const tool of res.result.tools) {
    assert.equal(tool.readOnlyHint, true);
  }
});

test('22. MCP tools/call executes get_portfolio_risk and decrements budget', async () => {
  const server = new SentinelMcpServer({ initialBudget: 3 });
  const res = await server.handleMessage({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'get_portfolio_risk',
      arguments: {
        state: {
          assets: [400_000, 350_000, 250_000],
          peakValueCents: 1_000_000,
          debtCents: 200_000,
          liqThresholdBps: 8000,
        },
      },
    },
  });
  assert.equal(res.result.isError, false);
  const payload = JSON.parse(res.result.content[0].text);
  assert.equal(payload.allowed, true);
  assert.equal(payload.remainingBudget, 2);
  assert.equal(payload.data.circuitBreakerTripped, false);
});

test('23. MCP tools/call executes check_liquidation_guard and detects liquidation risk', async () => {
  const server = new SentinelMcpServer({ initialBudget: 5 });
  const res = await server.handleMessage({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: {
      name: 'check_liquidation_guard',
      arguments: {
        assets: [500_000, 500_000],
        debtCents: 720_000,
        liqThresholdBps: 8000,
      },
    },
  });
  const payload = JSON.parse(res.result.content[0].text);
  assert.equal(payload.data.liquidationAlert, true);
  assert.equal(payload.data.healthFactorBps, 11111);
});

test('24. MCP tools/call executes evaluate_rebalance_policy and inspect_coin_metrics offline', async () => {
  const server = new SentinelMcpServer({ initialBudget: 5 });
  const reb = await server.handleMessage({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: {
      name: 'evaluate_rebalance_policy',
      arguments: {
        currentState: { assets: [700_000, 300_000], peakValueCents: 1_000_000, debtCents: 100_000, liqThresholdBps: 8000 },
        proposedAssets: [400_000, 350_000, 250_000],
      },
    },
  });
  const rebData = JSON.parse(reb.result.content[0].text);
  assert.equal(rebData.data.allowed, true);

  const coins = await server.handleMessage({
    jsonrpc: '2.0',
    id: 13,
    method: 'tools/call',
    params: {
      name: 'inspect_coin_metrics',
      arguments: { symbol: 'BTC' },
    },
  });
  const coinData = JSON.parse(coins.result.content[0].text);
  assert.equal(coinData.data.source, 'offline-fixture');
  assert.equal(coinData.data.coins[0].symbol, 'BTC');
});

test('25. MCP policy gate rejects unauthorized write/trade actions without consuming budget', async () => {
  const server = new SentinelMcpServer({ initialBudget: 4 });
  for (const forbidden of ['execute_trade', 'transfer_funds', 'write_config', 'unknown_mutation']) {
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: forbidden,
      method: 'tools/call',
      params: { name: forbidden, arguments: {} },
    });
    assert.equal(res.result.isError, true);
    const body = JSON.parse(res.result.content[0].text);
    assert.equal(body.allowed, false);
    assert.equal(body.reason, 'POLICY_DENIED');
    assert.equal(body.remainingBudget, 4);
  }
  assert.equal(server.getRemainingBudget(), 4);
});

test('26. MCP server denies read-only calls once rate-limit budget reaches zero', async () => {
  const server = new SentinelMcpServer({ initialBudget: 1 });
  const first = await server.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'inspect_coin_metrics', arguments: { symbol: 'ETH' } },
  });
  assert.equal(first.result.isError, false);
  assert.equal(server.getRemainingBudget(), 0);

  const second = await server.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'inspect_coin_metrics', arguments: { symbol: 'ETH' } },
  });
  assert.equal(second.result.isError, true);
  const body = JSON.parse(second.result.content[0].text);
  assert.equal(body.reason, 'RATE_LIMIT_EXHAUSTED');
  assert.equal(body.remainingBudget, 0);
});

test('27. MCP server returns standard JSON-RPC errors on malformed JSON, unknown method, and bad params', async () => {
  const server = new SentinelMcpServer();
  const parseErr = await server.handleRawJson('{bad json');
  assert.equal(parseErr.error.code, -32700);

  const methodErr = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'does/not/exist' });
  assert.equal(methodErr.error.code, -32601);

  const paramErr = await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: {} });
  assert.equal(paramErr.error.code, -32602);
});

test('28. attachMcpStdio processes newline-delimited JSON-RPC over Node streams', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const server = new SentinelMcpServer({ initialBudget: 2 });
  attachMcpStdio(server, input, output);

  const lines = [];
  output.on('data', (chunk) => {
    for (const part of chunk.toString('utf8').split('\n')) {
      if (part.trim()) lines.push(JSON.parse(part));
    }
  });

  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`);
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  input.end();

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].id, 1);
  assert.equal(lines[1].result.tools.length, 4);
});
