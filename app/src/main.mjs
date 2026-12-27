import {
  CoinStatsClient,
  OFFLINE_FIXTURES,
  SentinelMcpServer,
  buildPortfolioFromBalances,
  createOfflineCoinStatsClient,
  evaluatePortfolioRisk,
} from '../vendor/index.js';
import evidence from '../vendor/evidence.mjs';

const COLORS = ['#eab308', '#10b981', '#38bdf8', '#a78bfa', '#f97316', '#f43f5e'];

const SCENARIOS = {
  balanced: {
    assets: [
      { symbol: 'BTC', usd: 3500 },
      { symbol: 'ETH', usd: 3000 },
      { symbol: 'SOL', usd: 2000 },
      { symbol: 'USDC', usd: 1500 },
    ],
    peakUsd: 10500,
    debtUsd: 2500,
    liqThresholdPct: 80,
    policy: { maxConcPct: 45, maxDdPct: 20, minHf: 1.25, maxLtvPct: 70 },
  },
  crash: {
    assets: [
      { symbol: 'BTC', usd: 2600 },
      { symbol: 'ETH', usd: 1900 },
      { symbol: 'SOL', usd: 1100 },
      { symbol: 'USDC', usd: 1200 },
    ],
    peakUsd: 10000,
    debtUsd: 2500,
    liqThresholdPct: 80,
    policy: { maxConcPct: 45, maxDdPct: 20, minHf: 1.25, maxLtvPct: 70 },
  },
  depeg: {
    assets: [
      { symbol: 'BTC', usd: 2500 },
      { symbol: 'ETH', usd: 2000 },
      { symbol: 'USDe', usd: 800 },
    ],
    peakUsd: 8000,
    debtUsd: 4100,
    liqThresholdPct: 80,
    policy: { maxConcPct: 50, maxDdPct: 20, minHf: 1.25, maxLtvPct: 70 },
  },
  whale: {
    assets: [
      { symbol: 'BTC', usd: 6800 },
      { symbol: 'ETH', usd: 2200 },
      { symbol: 'USDC', usd: 1000 },
    ],
    peakUsd: 10000,
    debtUsd: 1000,
    liqThresholdPct: 80,
    policy: { maxConcPct: 45, maxDdPct: 20, minHf: 1.25, maxLtvPct: 70 },
  },
  liquidation: {
    assets: [
      { symbol: 'ETH', usd: 3500 },
      { symbol: 'BTC', usd: 3500 },
      { symbol: 'SOL', usd: 3000 },
    ],
    peakUsd: 10000,
    debtUsd: 7100,
    liqThresholdPct: 80,
    policy: { maxConcPct: 45, maxDdPct: 20, minHf: 1.25, maxLtvPct: 70 },
  },
};

const appState = {
  assets: structuredClone(SCENARIOS.balanced.assets),
  peakUsd: SCENARIOS.balanced.peakUsd,
  debtUsd: SCENARIOS.balanced.debtUsd,
  liqThresholdPct: SCENARIOS.balanced.liqThresholdPct,
  policy: structuredClone(SCENARIOS.balanced.policy),
  mcpServer: new SentinelMcpServer({ initialBudget: 12 }),
  mcpMaxBudget: 12,
};

const el = (id) => document.getElementById(id);

function toCents(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.round(n * 100);
}

function toBps(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.round(n * 100);
}

function formatUsdFromCents(cents) {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatPctFromBps(bps) {
  return `${(bps / 100).toFixed(2)}%`;
}

function currentPortfolioPayload() {
  return {
    state: {
      assets: appState.assets.map((a) => Math.max(0, Math.round(Number(a.usd) * 100))),
      peakValueCents: Math.max(0, Math.round(Number(appState.peakUsd) * 100)),
      debtCents: Math.max(0, Math.round(Number(appState.debtUsd) * 100)),
      liqThresholdBps: Math.max(0, Math.round(Number(appState.liqThresholdPct) * 100)),
    },
    policy: {
      maxSingleAssetBps: Math.max(0, Math.round(Number(appState.policy.maxConcPct) * 100)),
      maxDrawdownBps: Math.max(0, Math.round(Number(appState.policy.maxDdPct) * 100)),
      minHealthBps: Math.max(0, Math.round(Number(appState.policy.minHf) * 10000)),
      maxLtvBps: Math.max(0, Math.round(Number(appState.policy.maxLtvPct) * 100)),
    },
  };
}

function renderAssetRows(weightsBps) {
  const tbody = el('asset-rows');
  const bar = el('alloc-bar');
  tbody.innerHTML = '';
  bar.innerHTML = '';

  appState.assets.forEach((asset, idx) => {
    const wBps = weightsBps[idx] ?? 0;
    const color = COLORS[idx % COLORS.length];

    const seg = document.createElement('div');
    seg.className = 'alloc-seg';
    seg.style.width = `${(wBps / 100).toFixed(2)}%`;
    seg.style.background = color;
    seg.title = `${asset.symbol}: ${formatPctFromBps(wBps)}`;
    bar.appendChild(seg);

    const tr = document.createElement('tr');
    const symTd = document.createElement('td');
    const symInput = document.createElement('input');
    symInput.type = 'text';
    symInput.className = 'inline-input';
    symInput.value = asset.symbol;
    symInput.setAttribute('aria-label', `Asset ${idx + 1} symbol`);
    symInput.addEventListener('input', (e) => {
      appState.assets[idx].symbol = e.target.value.toUpperCase() || `ASSET${idx + 1}`;
    });
    symTd.appendChild(symInput);

    const valTd = document.createElement('td');
    const valInput = document.createElement('input');
    valInput.type = 'number';
    valInput.min = '0';
    valInput.step = '50';
    valInput.className = 'inline-input';
    valInput.value = String(asset.usd);
    valInput.setAttribute('aria-label', `Asset ${asset.symbol} USD value`);
    valInput.addEventListener('input', (e) => {
      appState.assets[idx].usd = Number(e.target.value);
      evaluateAndRender();
    });
    valTd.appendChild(valInput);

    const bpsTd = document.createElement('td');
    bpsTd.innerHTML = `<code>${wBps}</code>`;

    const shareTd = document.createElement('td');
    shareTd.innerHTML = `<span style="color:${color};font-weight:600">${formatPctFromBps(wBps)}</span>`;

    const actTd = document.createElement('td');
    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'btn btn-danger-ghost';
    rmBtn.textContent = 'Remove';
    rmBtn.disabled = appState.assets.length <= 1;
    rmBtn.addEventListener('click', () => {
      if (appState.assets.length > 1) {
        appState.assets.splice(idx, 1);
        evaluateAndRender();
      }
    });
    actTd.appendChild(rmBtn);

    tr.append(symTd, valTd, bpsTd, shareTd, actTd);
    tbody.appendChild(tr);
  });
}

function evaluateAndRender() {
  const errBanner = el('sim-error');
  try {
    const assetCents = appState.assets.map((a) => toCents(a.usd));
    const peakValueCents = toCents(appState.peakUsd);
    const debtCents = toCents(appState.debtUsd);
    const liqThresholdBps = toBps(appState.liqThresholdPct);

    const policy = {
      maxSingleAssetBps: toBps(appState.policy.maxConcPct),
      maxDrawdownBps: toBps(appState.policy.maxDdPct),
      minHealthBps: Math.round(Number(appState.policy.minHf) * 10000),
      maxLtvBps: toBps(appState.policy.maxLtvPct),
    };

    const evaluation = evaluatePortfolioRisk(
      { assets: assetCents, peakValueCents, debtCents, liqThresholdBps },
      policy,
    );

    errBanner.hidden = true;
    const weightSum = evaluation.weightsBps.reduce((a, b) => a + b, 0);

    el('kpi-total').textContent = formatUsdFromCents(evaluation.totalValueCents);
    el('kpi-weights-sum').textContent = `Weights: ${weightSum} bps`;
    el('kpi-hf').textContent = `${(evaluation.healthFactorBps / 10000).toFixed(2)}x`;
    el('kpi-hf-bps').textContent = `${evaluation.healthFactorBps} bps`;
    el('kpi-ltv').textContent = formatPctFromBps(evaluation.ltvBps);
    el('kpi-ltv-bps').textContent = `${evaluation.ltvBps} bps`;
    el('kpi-conc').textContent = formatPctFromBps(evaluation.concentrationBps);
    el('kpi-conc-bps').textContent = `${evaluation.concentrationBps} bps`;
    el('kpi-dd').textContent = formatPctFromBps(evaluation.drawdownBps);
    el('kpi-dd-bps').textContent = `${evaluation.drawdownBps} bps`;

    const pill = el('breaker-pill');
    pill.dataset.status = evaluation.circuitBreakerTripped ? 'tripped' : 'clear';
    pill.textContent = evaluation.circuitBreakerTripped
      ? 'CIRCUIT BREAKER: TRIPPED'
      : 'CIRCUIT BREAKER: CLEAR';

    const setChip = (id, label, tripped) => {
      const chip = el(id);
      chip.textContent = `${label}: ${tripped ? 'BREACH' : 'OK'}`;
      chip.classList.toggle('tripped', tripped);
    };
    setChip('alert-liq', 'Liquidation Guard', evaluation.liquidationAlert);
    setChip('alert-conc', 'Concentration Cap', evaluation.concentrationAlert);
    setChip('alert-dd', 'Drawdown Breaker', evaluation.drawdownAlert);

    renderAssetRows(evaluation.weightsBps);
  } catch (err) {
    errBanner.hidden = false;
    errBanner.textContent = err instanceof Error ? err.message : String(err);
  }
}

function syncInputsFromState() {
  el('input-peak').value = String(appState.peakUsd);
  el('input-debt').value = String(appState.debtUsd);
  el('input-liq-threshold').value = String(appState.liqThresholdPct);
  el('input-max-conc').value = String(appState.policy.maxConcPct);
  el('input-max-dd').value = String(appState.policy.maxDdPct);
  el('input-min-hf').value = String(appState.policy.minHf);
  el('input-max-ltv').value = String(appState.policy.maxLtvPct);
}

function loadScenario(key) {
  const sc = SCENARIOS[key];
  if (!sc) return;
  appState.assets = structuredClone(sc.assets);
  appState.peakUsd = sc.peakUsd;
  appState.debtUsd = sc.debtUsd;
  appState.liqThresholdPct = sc.liqThresholdPct;
  appState.policy = structuredClone(sc.policy);

  document.querySelectorAll('#scenario-buttons button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scenario === key);
  });

  syncInputsFromState();
  evaluateAndRender();
  populateMcpRequest();
}

function populateMcpRequest() {
  const action = el('mcp-action-select').value;
  const { state, policy } = currentPortfolioPayload();
  let args = {};

  if (action === 'get_portfolio_risk') {
    args = { state, policy };
  } else if (action === 'check_liquidation_guard') {
    args = {
      assets: state.assets,
      debtCents: state.debtCents,
      liqThresholdBps: state.liqThresholdBps,
      minHealthBps: policy.minHealthBps,
      maxLtvBps: policy.maxLtvBps,
    };
  } else if (action === 'evaluate_rebalance_policy') {
    const equalVal = Math.floor((state.assets.reduce((a, b) => a + b, 0) || 900000) / 3);
    args = {
      currentState: state,
      proposedAssets: [equalVal, equalVal, equalVal],
      policy,
    };
  } else if (action === 'inspect_coin_metrics') {
    args = { symbol: 'BTC', limit: 5 };
  } else {
    args = { symbol: 'BTC', side: 'SELL', amountUsd: 1000 };
  }

  const rpc = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: action, arguments: args },
  };
  el('mcp-request').value = JSON.stringify(rpc, null, 2);
}

function updateBudgetBadge() {
  el('mcp-budget-badge').textContent = `Budget: ${appState.mcpServer.getRemainingBudget()} / ${appState.mcpMaxBudget}`;
}

async function runMcpInspector() {
  const raw = el('mcp-request').value;
  const response = await appState.mcpServer.handleRawJson(raw);
  el('mcp-response').textContent = JSON.stringify(response, null, 2);
  updateBudgetBadge();

  if (response?.error) {
    el('mcp-verdict-label').textContent = `JSON-RPC Error (${response.error.code})`;
  } else if (response?.result?.isError) {
    el('mcp-verdict-label').textContent = 'Denied by Sentinel Policy Gate';
  } else {
    el('mcp-verdict-label').textContent = 'Allowed & Executed';
  }
}

function renderWitness() {
  el('witness-summary').textContent =
    `${evidence.theoremCount} Theorems • 0 Sorry • ${evidence.parityStatus}`;

  const theoremRows = el('theorem-rows');
  theoremRows.innerHTML = '';
  evidence.theorems.forEach((thm, i) => {
    const tr = document.createElement('tr');
    const axiomsText = thm.axioms.length ? thm.axioms.join(', ') : 'none (constructive)';
    tr.innerHTML = `<td>${i + 1}</td><td><code>Sentinel.${thm.name}</code></td><td><code>${axiomsText}</code></td>`;
    theoremRows.appendChild(tr);
  });

  const parityRows = el('parity-rows');
  parityRows.innerHTML = '';
  evidence.vectors.forEach((vec) => {
    const tr = document.createElement('tr');
    let outcome = '';
    if (vec.kind === 'portfolio') {
      outcome = `breaker=${vec.circuitBreakerTripped} hf=${vec.healthFactorBps} conc=${vec.concentrationBps}`;
    } else if (vec.kind === 'rebalance') {
      outcome = `allowed=${vec.allowed} conc=${vec.proposedConcentrationBps}`;
    } else {
      outcome = `allowed=${vec.allowed} budget=${vec.remainingBudgetBefore}->${vec.remainingBudgetAfter}`;
    }
    tr.innerHTML = `<td><code>${vec.name}</code></td><td>${vec.kind}</td><td><code>${outcome}</code></td>`;
    parityRows.appendChild(tr);
  });
}

async function loadOfflineReplay() {
  const client = createOfflineCoinStatsClient();
  const [balances, markets] = await Promise.all([
    client.getWalletBalance({ address: '0x0000000000000000000000000000000000000001' }),
    client.getMarkets(),
  ]);
  const snapshot = buildPortfolioFromBalances(balances, { debtCents: 180000 });
  appState.assets = snapshot.symbols.map((sym, idx) => ({
    symbol: sym,
    usd: Number((snapshot.state.assets[idx] / 100).toFixed(2)),
  }));
  appState.peakUsd = Number((snapshot.state.peakValueCents / 100).toFixed(2));
  appState.debtUsd = Number((snapshot.state.debtCents / 100).toFixed(2));

  syncInputsFromState();
  evaluateAndRender();
  populateMcpRequest();

  el('coinstats-mode-badge').textContent = 'Offline Fixture Loaded';
  el('coinstats-summary').innerHTML =
    `<strong>Offline Replay Hydrated:</strong> ${OFFLINE_FIXTURES.coins.length} coins, ` +
    `Market Cap $${(markets.marketCap / 1e12).toFixed(2)}T, BTC Dominance ${markets.btcDominance}%.`;
}

async function fetchLiveCoinStats() {
  const apiKey = el('input-api-key').value.trim();
  const wallet = el('input-wallet-address').value.trim();
  if (!apiKey) {
    el('coinstats-summary').innerHTML =
      '<span style="color:#fca5a5">Enter an X-API-KEY in memory first, or use "Load Offline Replay Snapshot".</span>';
    return;
  }

  el('coinstats-summary').textContent = 'Querying https://openapiv1.coinstats.app ...';
  try {
    const client = new CoinStatsClient({ apiKey, offline: false });
    const [coins, markets] = await Promise.all([client.getCoins({ limit: 5 }), client.getMarkets()]);
    let extra = '';
    if (wallet) {
      const balances = await client.getWalletBalance({ address: wallet });
      if (balances.length > 0) {
        const snap = buildPortfolioFromBalances(balances, { debtCents: Math.round(appState.debtUsd * 100) });
        appState.assets = snap.symbols.map((sym, idx) => ({
          symbol: sym,
          usd: Number((snap.state.assets[idx] / 100).toFixed(2)),
        }));
        syncInputsFromState();
        evaluateAndRender();
        extra = ` Hydrated ${balances.length} wallet balances.`;
      }
    }
    el('coinstats-mode-badge').textContent = 'Live OpenAPI v1';
    el('coinstats-summary').textContent =
      `Fetched ${coins.length} coins (BTC $${coins[0]?.price ?? 'N/A'}), Market Cap $${(markets.marketCap / 1e12).toFixed(2)}T.${extra}`;
  } catch (err) {
    el('coinstats-summary').textContent = `Live request failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

function wireEvents() {
  document.querySelectorAll('#scenario-buttons button').forEach((btn) => {
    btn.addEventListener('click', () => loadScenario(btn.dataset.scenario));
  });

  const bindNum = (id, setter) => {
    el(id).addEventListener('input', (e) => {
      setter(Number(e.target.value));
      evaluateAndRender();
    });
  };
  bindNum('input-peak', (v) => { appState.peakUsd = v; });
  bindNum('input-debt', (v) => { appState.debtUsd = v; });
  bindNum('input-liq-threshold', (v) => { appState.liqThresholdPct = v; });
  bindNum('input-max-conc', (v) => { appState.policy.maxConcPct = v; });
  bindNum('input-max-dd', (v) => { appState.policy.maxDdPct = v; });
  bindNum('input-min-hf', (v) => { appState.policy.minHf = v; });
  bindNum('input-max-ltv', (v) => { appState.policy.maxLtvPct = v; });

  el('btn-add-asset').addEventListener('click', () => {
    appState.assets.push({ symbol: `ASSET${appState.assets.length + 1}`, usd: 1000 });
    evaluateAndRender();
  });

  el('mcp-action-select').addEventListener('change', populateMcpRequest);
  el('btn-mcp-run').addEventListener('click', () => { void runMcpInspector(); });
  el('btn-mcp-reset').addEventListener('click', () => {
    appState.mcpServer.resetBudget(appState.mcpMaxBudget);
    updateBudgetBadge();
    el('mcp-verdict-label').textContent = 'Budget reset';
  });

  el('btn-load-offline').addEventListener('click', () => { void loadOfflineReplay(); });
  el('btn-fetch-live').addEventListener('click', () => { void fetchLiveCoinStats(); });
}

wireEvents();
syncInputsFromState();
evaluateAndRender();
populateMcpRequest();
updateBudgetBadge();
renderWitness();
