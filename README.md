# CoinStatsSentinel

Formally verified portfolio risk kernel, zero-dependency CoinStats OpenAPI v1 TypeScript SDK, fail-closed Model Context Protocol (MCP) JSON-RPC 2.0 server, and offline-capable browser cockpit.

**Live Cockpit:** https://mahofmahof.github.io/coinstats-sentinel/  
**License:** MIT

## Architecture

```text
+-------------------------------------------------------------------+
|  CoinStats OpenAPI v1 (opt-in X-API-KEY) / Offline Replay Fixtures |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|  @coinstatssentinel/sdk  (Zero Runtime Deps, Node 22 + Browser)   |
|  - sdk/src/coinstats.ts  : /coins, /wallet/balance, /markets, ... |
|  - sdk/src/risk.ts       : Exact integer bps risk & policy math   |
|  - sdk/src/mcp-core.ts   : Read-only MCP JSON-RPC 2.0 server      |
|  - sdk/src/mcp.ts        : CLI stdio transport                    |
+----------------+----------------------------------+---------------+
                 | 12/12 Byte-Exact Parity          |
                 v                                  v
+--------------------------------+   +------------------------------+
|  Lean 4.30.0 Kernel (lean/)    |   |  Offline Cockpit (app/)      |
|  - Sentinel.lean (10 theorems) |   |  - Portfolio risk simulator  |
|  - Audit.lean (standard axioms)|   |  - Stress scenarios & MCP UI |
|  - Parity.lean (12 vectors)    |   |  - Lean 4 witness viewer     |
+--------------------------------+   +------------------------------+
```

## Verified Scope

- **Lean 4.30.0 (`lean/`, no Mathlib / no Lake packages):**
  - `lean/Sentinel.lean`: **10 proved theorems** (`0 sorry`, `0 warnings`, standard axioms only: `propext`, `Classical.choice`, `Quot.sound`) covering:
    1. Portfolio valuation monotonicity (`totalValue_cons_ge`)
    2. Exact `10,000 bps` allocation conservation (`normalizedWeights_sum_eq_10000`)
    3. Health-factor debt & collateral monotonicity (`healthFactor_monotone_debt`, `healthFactor_monotone_collateral`)
    4. LTV debt monotonicity (`ltv_monotone_debt`)
    5. Fail-closed liquidation alert on zero-collateral debt (`liquidationAlert_fail_closed_zero_collateral`)
    6. Single-asset concentration cap soundness (`concentrationAlert_sound`)
    7. Peak drawdown circuit-breaker soundness (`drawdownAlert_sound_trips_breaker`)
    8. Non-read-only MCP action denial (`mcpGate_denies_non_readonly`)
    9. MCP rate-limit budget monotonicity & zero-budget exhaustion (`mcpGate_budget_monotone_and_exhaustion`)
  - `lean/Audit.lean` & `lean/Parity.lean`: Axiom audit and **12/12 byte-exact parity** check against `@coinstatssentinel/sdk`.
- **Zero-Dependency TypeScript SDK (`sdk/`):**
  - Package `@coinstatssentinel/sdk` with zero runtime npm dependencies.
  - CoinStats OpenAPI v1 client supporting `/coins`, `/wallet/balance`, `/wallet/transactions`, `/markets`, and `/fiats`, plus deterministic offline replay fixtures.
  - **28 unit tests** in `sdk/test/sdk.test.mjs` run on Node 22.
- **Offline Browser Cockpit (`app/` → `dist/`):**
  - Zero CDN links and zero external runtime requests in offline mode.
  - Verified in Playwright Chromium across desktop (`1440×960`) and mobile (`360×800`) viewports.

## MCP Setup (Claude Desktop / Cursor)

Build the SDK first (`npm run build`), then register the stdio server in your MCP client config:

```json
{
  "mcpServers": {
    "coinstats-sentinel": {
      "command": "node",
      "args": ["/path/to/coinstats-sentinel/sdk/dist/mcp.js"],
      "env": {
        "SENTINEL_MCP_BUDGET": "100"
      }
    }
  }
}
```

Optionally set `"COINSTATS_API_KEY": "<your-key>"` in `env` to enable live CoinStats OpenAPI v1 lookups for `inspect_coin_metrics`. Without `COINSTATS_API_KEY`, the server runs deterministically against offline replay fixtures.

Exposed read-only tools:
- `get_portfolio_risk`
- `check_liquidation_guard`
- `evaluate_rebalance_policy`
- `inspect_coin_metrics`

Write/trade actions (`execute_trade`, `transfer_funds`, `write_config`, or any unknown tool) are rejected fail-closed by the policy gate without consuming rate-limit budget.

## Local Run & Verification

Requires Node.js 22+ and Lean `v4.30.0` (via `elan` matching `lean-toolchain`):

```bash
npm ci
npm test
npm run build
npx playwright test
```

To serve the static cockpit locally after building:

```bash
npm run serve
```
