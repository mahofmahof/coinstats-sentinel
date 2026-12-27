import Sentinel

open Sentinel

def natListJson (xs : List Nat) : String :=
  "[" ++ String.intercalate "," (xs.map toString) ++ "]"

def boolJson (b : Bool) : String :=
  if b then "true" else "false"

def evalPortfolioJson (name : String) (s : PortfolioState) (p : RiskPolicy) : String :=
  let total := totalValue s.assets
  let weights := normalizedWeightsBps s.assets
  let conc := concentrationBps s.assets
  let dd := drawdownBps total s.peakValueCents
  let ltv := ltvBps s.debtCents total
  let hf := healthFactorBps total s.liqThresholdBps s.debtCents
  let liqA := liquidationAlert s p
  let concA := concentrationAlert s p
  let ddA := drawdownAlert s p
  let trip := circuitBreakerTripped s p
  "{\"kind\":\"portfolio\"" ++
  ",\"name\":\"" ++ name ++ "\"" ++
  ",\"totalValueCents\":" ++ toString total ++
  ",\"weightsBps\":" ++ natListJson weights ++
  ",\"concentrationBps\":" ++ toString conc ++
  ",\"drawdownBps\":" ++ toString dd ++
  ",\"ltvBps\":" ++ toString ltv ++
  ",\"healthFactorBps\":" ++ toString hf ++
  ",\"liquidationAlert\":" ++ boolJson liqA ++
  ",\"concentrationAlert\":" ++ boolJson concA ++
  ",\"drawdownAlert\":" ++ boolJson ddA ++
  ",\"circuitBreakerTripped\":" ++ boolJson trip ++ "}"

def evalRebalanceJson (name : String) (s : PortfolioState) (proposed : List Nat) (p : RiskPolicy) : String :=
  let allowed := rebalancePolicyAllowed s proposed p
  let nextState := { s with assets := proposed }
  let conc := concentrationBps proposed
  let trip := circuitBreakerTripped nextState p
  "{\"kind\":\"rebalance\"" ++
  ",\"name\":\"" ++ name ++ "\"" ++
  ",\"allowed\":" ++ boolJson allowed ++
  ",\"proposedTotalCents\":" ++ toString (totalValue proposed) ++
  ",\"proposedWeightsBps\":" ++ natListJson (normalizedWeightsBps proposed) ++
  ",\"proposedConcentrationBps\":" ++ toString conc ++
  ",\"circuitBreakerTripped\":" ++ boolJson trip ++ "}"

def toolName : ToolAction → String
  | .getPortfolioRisk => "get_portfolio_risk"
  | .checkLiquidationGuard => "check_liquidation_guard"
  | .evaluateRebalancePolicy => "evaluate_rebalance_policy"
  | .inspectCoinMetrics => "inspect_coin_metrics"
  | .executeTrade => "execute_trade"
  | .transferFunds => "transfer_funds"
  | .writeConfig => "write_config"

def evalMcpJson (name : String) (action : ToolAction) (budget : Nat) : String :=
  let dec := evaluateMcpGate action { remainingBudget := budget }
  "{\"kind\":\"mcp\"" ++
  ",\"name\":\"" ++ name ++ "\"" ++
  ",\"action\":\"" ++ toolName action ++ "\"" ++
  ",\"readOnly\":" ++ boolJson (isReadOnlyTool action) ++
  ",\"allowed\":" ++ boolJson dec.allowed ++
  ",\"remainingBudgetBefore\":" ++ toString budget ++
  ",\"remainingBudgetAfter\":" ++ toString dec.nextState.remainingBudget ++ "}"

def defaultPolicy : RiskPolicy :=
  { maxSingleAssetBps := 4500
  , maxDrawdownBps := 2000
  , minHealthBps := 12500
  , maxLtvBps := 7000 }

def parityLines : List String :=
  [ evalPortfolioJson "v01_healthy_balanced"
      { assets := [350000, 300000, 200000, 150000], peakValueCents := 1050000, debtCents := 250000, liqThresholdBps := 8000 }
      defaultPolicy
  , evalPortfolioJson "v02_rounding_remainder"
      { assets := [100001, 100001, 100001], peakValueCents := 300003, debtCents := 0, liqThresholdBps := 8000 }
      defaultPolicy
  , evalPortfolioJson "v03_whale_concentration"
      { assets := [700000, 200000, 100000], peakValueCents := 1000000, debtCents := 100000, liqThresholdBps := 8000 }
      defaultPolicy
  , evalPortfolioJson "v04_market_crash_drawdown"
      { assets := [300000, 250000, 200000], peakValueCents := 1000000, debtCents := 200000, liqThresholdBps := 8000 }
      defaultPolicy
  , evalPortfolioJson "v05_liquidation_health_breach"
      { assets := [350000, 350000, 300000], peakValueCents := 1000000, debtCents := 680000, liqThresholdBps := 8000 }
      defaultPolicy
  , evalPortfolioJson "v06_ltv_breach_high_threshold"
      { assets := [350000, 350000, 300000], peakValueCents := 1000000, debtCents := 720000, liqThresholdBps := 9500 }
      defaultPolicy
  , evalPortfolioJson "v07_zero_collateral_with_debt"
      { assets := [0, 0], peakValueCents := 500000, debtCents := 10000, liqThresholdBps := 8000 }
      defaultPolicy
  , evalRebalanceJson "v08_rebalance_pass"
      { assets := [700000, 200000, 100000], peakValueCents := 1000000, debtCents := 200000, liqThresholdBps := 8000 }
      [400000, 350000, 250000]
      defaultPolicy
  , evalRebalanceJson "v09_rebalance_reject_concentration"
      { assets := [400000, 350000, 250000], peakValueCents := 1000000, debtCents := 200000, liqThresholdBps := 8000 }
      [600000, 250000, 150000]
      defaultPolicy
  , evalMcpJson "v10_mcp_allow_readonly" ToolAction.getPortfolioRisk 5
  , evalMcpJson "v11_mcp_deny_execute_trade" ToolAction.executeTrade 5
  , evalMcpJson "v12_mcp_deny_budget_exhausted" ToolAction.inspectCoinMetrics 0
  ]

def main : IO Unit := do
  for line in parityLines do
    IO.println line
