namespace Sentinel

def BPS_SCALE : Nat := 10000
def HEALTH_INFINITY_BPS : Nat := 1000000
def LTV_MAX_SENTINEL_BPS : Nat := 1000000

structure PortfolioState where
  assets : List Nat
  peakValueCents : Nat
  debtCents : Nat
  liqThresholdBps : Nat
  deriving Repr, DecidableEq

structure RiskPolicy where
  maxSingleAssetBps : Nat
  maxDrawdownBps : Nat
  minHealthBps : Nat
  maxLtvBps : Nat
  deriving Repr, DecidableEq

def sumList : List Nat → Nat
  | [] => 0
  | x :: xs => x + sumList xs

def totalValue (assets : List Nat) : Nat :=
  sumList assets

def maxList : List Nat → Nat
  | [] => 0
  | x :: xs => max x (maxList xs)

def maxAssetValue (assets : List Nat) : Nat :=
  maxList assets

def rawWeightBps (val total : Nat) : Nat :=
  if total == 0 then 0 else (val * BPS_SCALE) / total

def rawWeightsBps (assets : List Nat) : List Nat :=
  let total := totalValue assets
  assets.map (fun v => rawWeightBps v total)

def normalizedWeightsBps (assets : List Nat) : List Nat :=
  let total := totalValue assets
  if total == 0 then
    assets.map (fun _ => 0)
  else
    let raw := assets.map (fun v => (v * BPS_SCALE) / total)
    let rem := BPS_SCALE - sumList raw
    match raw with
    | [] => []
    | w0 :: ws => (w0 + rem) :: ws

def concentrationBps (assets : List Nat) : Nat :=
  let total := totalValue assets
  if total == 0 then 0 else (maxAssetValue assets * BPS_SCALE) / total

def drawdownBps (total peak : Nat) : Nat :=
  if peak == 0 then 0
  else if total >= peak then 0
  else ((peak - total) * BPS_SCALE) / peak

def ltvBps (debt total : Nat) : Nat :=
  if debt == 0 then 0
  else if total == 0 then LTV_MAX_SENTINEL_BPS
  else (debt * BPS_SCALE) / total

def healthFactorBps (total liqThresholdBps debt : Nat) : Nat :=
  if debt == 0 then HEALTH_INFINITY_BPS
  else (total * liqThresholdBps) / debt

def liquidationAlert (s : PortfolioState) (p : RiskPolicy) : Bool :=
  let total := totalValue s.assets
  decide (healthFactorBps total s.liqThresholdBps s.debtCents < p.minHealthBps) ||
  decide (ltvBps s.debtCents total > p.maxLtvBps)

def concentrationAlert (s : PortfolioState) (p : RiskPolicy) : Bool :=
  decide (concentrationBps s.assets > p.maxSingleAssetBps)

def drawdownAlert (s : PortfolioState) (p : RiskPolicy) : Bool :=
  decide (drawdownBps (totalValue s.assets) s.peakValueCents > p.maxDrawdownBps)

def circuitBreakerTripped (s : PortfolioState) (p : RiskPolicy) : Bool :=
  liquidationAlert s p || concentrationAlert s p || drawdownAlert s p

def rebalancePolicyAllowed (current : PortfolioState) (proposedAssets : List Nat) (p : RiskPolicy) : Bool :=
  let proposed : PortfolioState := { current with assets := proposedAssets }
  !(circuitBreakerTripped proposed p)

inductive ToolAction
  | getPortfolioRisk
  | checkLiquidationGuard
  | evaluateRebalancePolicy
  | inspectCoinMetrics
  | executeTrade
  | transferFunds
  | writeConfig
  deriving Repr, DecidableEq

def isReadOnlyTool : ToolAction → Bool
  | .getPortfolioRisk => true
  | .checkLiquidationGuard => true
  | .evaluateRebalancePolicy => true
  | .inspectCoinMetrics => true
  | .executeTrade => false
  | .transferFunds => false
  | .writeConfig => false

structure McpGateState where
  remainingBudget : Nat
  deriving Repr, DecidableEq

structure McpGateDecision where
  allowed : Bool
  nextState : McpGateState
  deriving Repr, DecidableEq

def evaluateMcpGate (action : ToolAction) (gate : McpGateState) : McpGateDecision :=
  if isReadOnlyTool action && decide (0 < gate.remainingBudget) then
    { allowed := true, nextState := { remainingBudget := gate.remainingBudget - 1 } }
  else
    { allowed := false, nextState := gate }

-- Auxiliary arithmetic lemmas

private theorem div_add_div_le (a b t : Nat) (ht : 0 < t) :
    a / t + b / t ≤ (a + b) / t := by
  rw [Nat.le_div_iff_mul_le ht]
  have h1 : (a / t) * t ≤ a := Nat.div_mul_le_self a t
  have h2 : (b / t) * t ≤ b := Nat.div_mul_le_self b t
  calc
    (a / t + b / t) * t = (a / t) * t + (b / t) * t := Nat.add_mul _ _ _
    _ ≤ a + b := Nat.add_le_add h1 h2

private theorem sum_scaled_div_le (xs : List Nat) (t : Nat) (ht : 0 < t) :
    sumList (xs.map (fun v => (v * BPS_SCALE) / t)) ≤ (sumList xs * BPS_SCALE) / t := by
  induction xs with
  | nil => simp [sumList]
  | cons x xs ih =>
    simp only [List.map_cons, sumList]
    have hadd : (x * BPS_SCALE) / t + sumList (xs.map (fun v => (v * BPS_SCALE) / t))
        ≤ (x * BPS_SCALE) / t + (sumList xs * BPS_SCALE) / t :=
      Nat.add_le_add_left ih _
    have hdiv : (x * BPS_SCALE) / t + (sumList xs * BPS_SCALE) / t
        ≤ (x * BPS_SCALE + sumList xs * BPS_SCALE) / t :=
      div_add_div_le (x * BPS_SCALE) (sumList xs * BPS_SCALE) t ht
    rw [← Nat.add_mul] at hdiv
    exact Nat.le_trans hadd hdiv

private theorem mem_le_maxList {a : Nat} {xs : List Nat} (h : a ∈ xs) :
    a ≤ maxList xs := by
  induction xs with
  | nil => cases h
  | cons x xs ih =>
    simp only [List.mem_cons] at h
    cases h with
    | inl hax =>
      subst hax
      exact Nat.le_max_left a (maxList xs)
    | inr hmem =>
      exact Nat.le_trans (ih hmem) (Nat.le_max_right x (maxList xs))

-- 10 Verified Theorems

theorem totalValue_cons_ge (a : Nat) (xs : List Nat) :
    totalValue (a :: xs) = a + totalValue xs ∧ totalValue xs ≤ totalValue (a :: xs) := by
  exact ⟨rfl, Nat.le_add_left (sumList xs) a⟩

theorem normalizedWeights_sum_eq_10000 (assets : List Nat) (hpos : 0 < totalValue assets) :
    sumList (normalizedWeightsBps assets) = BPS_SCALE := by
  have hne : totalValue assets ≠ 0 := Nat.ne_of_gt hpos
  have hsum_le : sumList (assets.map (fun v => (v * BPS_SCALE) / totalValue assets)) ≤ BPS_SCALE := by
    have h := sum_scaled_div_le assets (totalValue assets) hpos
    have hmul : (totalValue assets * BPS_SCALE) / totalValue assets = BPS_SCALE :=
      Nat.mul_div_cancel_left BPS_SCALE hpos
    change sumList (assets.map (fun v => (v * BPS_SCALE) / totalValue assets)) ≤
      (totalValue assets * BPS_SCALE) / totalValue assets at h
    rw [hmul] at h
    exact h
  cases assets with
  | nil =>
    simp [totalValue, sumList] at hpos
  | cons a xs =>
    simp only [normalizedWeightsBps]
    have hbeq : (totalValue (a :: xs) == 0) = false := beq_false_of_ne hne
    rw [hbeq]
    simp only [if_neg Bool.false_ne_true, List.map_cons, sumList]
    have hrem : (a * BPS_SCALE) / totalValue (a :: xs) +
        sumList (xs.map (fun v => (v * BPS_SCALE) / totalValue (a :: xs))) ≤ BPS_SCALE := by
      simpa [List.map_cons, sumList] using hsum_le
    omega

theorem healthFactor_monotone_debt (total liq d1 d2 : Nat)
    (hd1 : 0 < d1) (hle : d1 ≤ d2) :
    healthFactorBps total liq d2 ≤ healthFactorBps total liq d1 := by
  have hd2 : 0 < d2 := Nat.lt_of_lt_of_le hd1 hle
  simp only [healthFactorBps]
  have hb1 : (d1 == 0) = false := beq_false_of_ne (Nat.ne_of_gt hd1)
  have hb2 : (d2 == 0) = false := beq_false_of_ne (Nat.ne_of_gt hd2)
  rw [hb1, hb2]
  simp only [if_neg Bool.false_ne_true]
  exact Nat.div_le_div_left hle hd1

theorem healthFactor_monotone_collateral (t1 t2 liq debt : Nat) (hle : t1 ≤ t2) :
    healthFactorBps t1 liq debt ≤ healthFactorBps t2 liq debt := by
  simp only [healthFactorBps]
  by_cases h : debt = 0
  · subst h
    simp
  · have hb : (debt == 0) = false := beq_false_of_ne h
    rw [hb]
    simp only [if_neg Bool.false_ne_true]
    exact Nat.div_le_div_right (Nat.mul_le_mul_right liq hle)

theorem ltv_monotone_debt (d1 d2 total : Nat) (hle : d1 ≤ d2) :
    ltvBps d1 total ≤ ltvBps d2 total := by
  simp only [ltvBps]
  by_cases h1 : d1 = 0
  · subst h1
    simp
  · have h2 : d2 ≠ 0 := by omega
    have hb1 : (d1 == 0) = false := beq_false_of_ne h1
    have hb2 : (d2 == 0) = false := beq_false_of_ne h2
    rw [hb1, hb2]
    simp only [if_neg Bool.false_ne_true]
    by_cases ht : total = 0
    · subst ht
      simp
    · have hbt : (total == 0) = false := beq_false_of_ne ht
      rw [hbt]
      simp only [if_neg Bool.false_ne_true]
      exact Nat.div_le_div_right (Nat.mul_le_mul_right BPS_SCALE hle)

theorem liquidationAlert_fail_closed_zero_collateral (s : PortfolioState) (p : RiskPolicy)
    (htotal : totalValue s.assets = 0) (hdebt : 0 < s.debtCents) (hmin : 0 < p.minHealthBps) :
    liquidationAlert s p = true := by
  simp only [liquidationAlert, htotal]
  have hd : (s.debtCents == 0) = false := beq_false_of_ne (Nat.ne_of_gt hdebt)
  have hhf : healthFactorBps 0 s.liqThresholdBps s.debtCents = 0 := by
    simp [healthFactorBps, hd]
  rw [hhf]
  have hdec : decide (0 < p.minHealthBps) = true := decide_eq_true hmin
  simp [hdec]

theorem concentrationAlert_sound (s : PortfolioState) (p : RiskPolicy) (a : Nat)
    (hpos : 0 < totalValue s.assets) (hmem : a ∈ s.assets)
    (hbreach : (a * BPS_SCALE) / totalValue s.assets > p.maxSingleAssetBps) :
    concentrationAlert s p = true := by
  have hmax : a ≤ maxAssetValue s.assets := mem_le_maxList hmem
  have hdiv : (a * BPS_SCALE) / totalValue s.assets ≤
      (maxAssetValue s.assets * BPS_SCALE) / totalValue s.assets :=
    Nat.div_le_div_right (Nat.mul_le_mul_right BPS_SCALE hmax)
  have hcb : concentrationBps s.assets = (maxAssetValue s.assets * BPS_SCALE) / totalValue s.assets := by
    have hne : totalValue s.assets ≠ 0 := Nat.ne_of_gt hpos
    have hb : (totalValue s.assets == 0) = false := beq_false_of_ne hne
    simp [concentrationBps, hb]
  have hgt : concentrationBps s.assets > p.maxSingleAssetBps := by omega
  simp [concentrationAlert, decide_eq_true hgt]

theorem drawdownAlert_sound_trips_breaker (s : PortfolioState) (p : RiskPolicy)
    (hpeak : 0 < s.peakValueCents) (hdrop : totalValue s.assets < s.peakValueCents)
    (hbreach : ((s.peakValueCents - totalValue s.assets) * BPS_SCALE) / s.peakValueCents > p.maxDrawdownBps) :
    drawdownAlert s p = true ∧ circuitBreakerTripped s p = true := by
  have hne : s.peakValueCents ≠ 0 := Nat.ne_of_gt hpeak
  have hb : (s.peakValueCents == 0) = false := beq_false_of_ne hne
  have hge : ¬ (totalValue s.assets ≥ s.peakValueCents) := Nat.not_le_of_gt hdrop
  have hdd : drawdownBps (totalValue s.assets) s.peakValueCents =
      ((s.peakValueCents - totalValue s.assets) * BPS_SCALE) / s.peakValueCents := by
    simp [drawdownBps, hb, hge]
  have halert : drawdownAlert s p = true := by
    simp [drawdownAlert, hdd, decide_eq_true hbreach]
  exact ⟨halert, by simp [circuitBreakerTripped, halert]⟩

theorem mcpGate_denies_non_readonly (action : ToolAction) (gate : McpGateState)
    (hnot : isReadOnlyTool action = false) :
    evaluateMcpGate action gate = { allowed := false, nextState := gate } := by
  simp [evaluateMcpGate, hnot]

theorem mcpGate_budget_monotone_and_exhaustion (action : ToolAction) (gate : McpGateState) :
    (evaluateMcpGate action gate).nextState.remainingBudget ≤ gate.remainingBudget ∧
    (gate.remainingBudget = 0 →
      evaluateMcpGate action gate = { allowed := false, nextState := gate }) := by
  constructor
  · simp only [evaluateMcpGate]
    split
    · exact Nat.sub_le _ _
    · exact Nat.le_refl _
  · intro hzero
    simp [evaluateMcpGate, hzero]

end Sentinel
