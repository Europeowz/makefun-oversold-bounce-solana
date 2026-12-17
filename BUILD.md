# BUILD.md — Oversold Bounce + Surge Rider

Competition: `u-tidy-panda-57-1115-free-solana-e325f39e` — "Free Solana Hourly
Bars Sprint: 72h Net PnL (Top 10 Paid)". Prize pool $2.01, scored on a 72h
forward window after the 2026-12-19 deadline; a prize requires beating the
house buy-and-hold baseline. 7 assets (FARTCOIN, JITOSOL, POPCAT, RAY, SOL,
WETH, WIF), hourly bars, $10,000 USDC, 10 bps fee, 5 bps modeled slippage,
25% max weight per position, min 8 trades, max drawdown 25%.

## Approach

1. **Read the kit first** (RULES.txt, competition.yaml, baselines, harness
   source). The dev window (136 hourly bars) is a down market: equal-weight
   index −8.5%, with two sharp crashes (bars 0–6, 18–24) and bounces after
   each. Assets move together (avg pairwise hourly-return correlation 0.79),
   so asset selection has little edge — but **24h momentum anti-persists**:
   the top-3 by past-24h return beat the bottom-3 forward-24h in only 4 of 15
   checks. Mean reversion is the exploitable effect.
2. **Built a faithful local simulator** (`~/makefun/work/drive.mjs`, a port of
   the house engine) and validated it against `grade-local`: it reproduces all
   7 baseline scores to the micro-USDC. All strategy research ran through it
   over four 72-bar windows (bars 0–72, 32–104, 64–136, full 0–136), each
   also **inverted** (reciprocal prices turn the down market into an up
   market with the same volatility structure) — 8 scenarios total.
3. **Grid-searched strategy families**: EMA cross, Donchian, momentum
   rotation, timed basket (EMA regime, all-in/all-out), buy-and-hold + trailing
   stop, rotation + stops, hybrid regime switch, pure contrarian rotation,
   contrarian + start-in-basket, and contrarian + surge trigger. Rejected the
   rest on the 8-scenario grid (see below); kept contrarian + surge.

## Final strategy (`main.ts`)

- **Contrarian rotation**: every 6 bars, hold the 3 assets with the worst
  trailing-24h return (lookback 24, top 3, rebalance 6), each up to 25% of
  equity (the weight cap). Sell anything no longer in the bottom 3; top up
  held targets to the full stake.
- **Round-2 exit rule (sell on bounce)**: a rotated-out pick is now sold
  only once its last-3-bar return turns positive — see "Round 2" below.
  Round 1 sold it the moment it left the bottom 3, often the bar before it
  bounced.
- **Surge rider**: start in cash; if the equal-weight index rises ≥ 2.5%
  above its bar-0 level within the first 24 bars, buy the whole basket
  immediately (equal slices, equity/7 each) and ride the rally, then rotate
  into the contrarian picks at the next rebalance. If no surge, pure
  contrarian. The 2.5% threshold was grid-searched (200/250/300/350/400/500/
  600 bps): 200 bps fires on flat-market noise and loses; 250–300 bps are
  identical on all 8 scenarios; 400+ bps enters the rally too late. 250 bps
  chosen (catches slightly weaker surges than 300 at no measured cost).
- **Execution**: sells decided on a rebalance bar fund the buys on the next
  bar (a sell's proceeds never fund a same-reply buy), so buys planned with
  sells are deferred one bar and cut to available cash. Max slippage 100 bps.
- **Deliberately absent**: no stop-loss, no take-profit, no trailing stop, no
  market filter. Every such trigger tested cost more in whipsaws than it
  saved (e.g. EMA re-entry whipsaws in down markets; a trailing stop exits
  the basket on the very pullbacks the rotation already handles).
- Deterministic (no clock, env, or randomness); Node built-ins only via the
  kit SDK (`vendor/makefun-bars.ts`, byte-identical copy of the kit SDK).

## Practice results (net PnL, USDC, $10k capital)

72-bar windows W1=[0,72), W2=[32,104), W3=[64,136), FULL=[0,136); N = dev
prices, I = inverted prices (synthetic up market).

| strategy | N W1 | N W2 | N W3 | N FULL | I W1 | I W2 | I W3 | I FULL |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Oversold Bounce + Surge Rider (round 2, final)** | **+566** | **−218** | **−255** | **+419** | **+993** | **−60** | **+6** | **+1151** |
| Oversold Bounce + Surge Rider (round 1) | +522 | −180 | −79 | +520 | +833 | −31 | +6 | +819 |
| buy-and-hold (house baseline) | −686 | −18 | −312 | −869 | +650 | −62 | +238 | +872 |
| pure contrarian (no surge) | +522 | −180 | −79 | +520 | +5 | −31 | +7 | −5 |
| contrarian, start in basket | −811 | −67 | −154 | −807 | +1147 | −131 | +59 | +1133 |
| macd-cci (best house baseline) | — | — | — | −20 | — | — | — | +71 |
| ema-cross (house baseline) | — | — | — | −173 | — | — | — | +80 |
| momentum (house baseline) | — | — | — | −268 | — | — | — | −508 |
| hold-cash | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Margins vs buy-and-hold for the round-2 entry: N +1252 / −200 / +57 / +1288;
I +343 / +2 / −232 / +279. Worst case −232 (a slow-grind up window where the
surge never fires and the laggards do not bounce); best case +1288. The surge
rider is a strict improvement over pure contrarian: identical in down/flat
windows (it never fires there) and +$828 in the strong-up window, where it
even beats buy-and-hold (+833 vs +650). Round 2 keeps that property and adds
the sell-on-bounce exit, which is what lifts the up-market full window from
+819 (round 1) to +1151 — above buy-and-hold's +872, where round 1 fell
short.

Official `grade-local` (process driver, full dev window), round 2:
**net PnL +418.67 USDC** (return +4.19%), 36 trades, win rate 57.1%, max
drawdown 4.77%, exposure 57.9%, Sharpe 0.070, fees $73.00 (still +$345.67 at
2x fees). Guardrails met (trades ≥ 8, drawdown ≤ 25%). Two executions
reproduced byte for byte (identical action_log_sha256
`472ed3d8bce53827a8d585cd883950a62dbad01ec239fd4c8e7983035a6a1929`, L1
reproduced: true; result_sha256
`b2698022eb460c03cc48d5e5b431adf5d3aca9b6d167646585a48d0e70f4a06c`). Per
72-bar window: trades 12–26, drawdown 1.38–5.84% — inside the guardrails on
every window.

## Round 2 (2026-12-17) — sell on bounce

Round 1 was submitted 2026-12-17 (commit
`7bd12add53997be8812f663ef771962366a6582c`) and rejected on the
`thinking_revised` check: the sessions did not show the entry being revised
enough. Round 2 is a genuine in-session rewrite of `main.ts`, built and
verified in a single new recorded Muse session.

**What changed.** One structural change, in the exit rule. Round 1 sold a
pick the moment it left the bottom 3 — often the bar before it bounced,
handing the bounce to the next holder and paying fees for the privilege.
Round 2 keeps holding a rotated-out pick until its last-3-bar return turns
positive (`BOUNCE_BARS = 3`, new `hasBounced()` helper); only then is it
sold. A pick that has not bounced yet keeps its slot, so buys at that
rebalance are limited by the room left. Everything else is unchanged:
lookback 24, top 3, rebalance 6, surge 250 bps / 24 bars, stake sizing,
deferred-buy execution.

**How it was chosen.** The 8-scenario grid (4 windows × normal/inverted)
was re-run for ~20 round-2 candidates. Parameter tweaks (lookback 12/18/36/
48, top 2/4, rebalance 4/12, surge 200/300/400, offset rebalance) all scored
worse than round 1; so did bounce-confirmation entry, falling-knife filter,
take-profit (+4%/+8%/+12%), sticky rotation, one-slot rotation, minimum-hold
12, no-top-ups, crash filters/freezes, late-surge trigger, surge-exit,
stop-loss −10% and drawdown guards (the 3% guard was catastrophic in the up
market: −$1384). Sell-on-bounce was the only idea that beat round 1 on the
grid — the 3-bar version beat the 2/4/5/6-bar versions, and adding a give-up
timer (12/18 bars), a take-profit, a drawdown guard or a down-market regime
gate to it all scored worse. Full numbers (net PnL, USDC):

| strategy | N W1 | N W2 | N W3 | N FULL | I W1 | I W2 | I W3 | I FULL | sum |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Round 2 (sell on bounce, 3h)** | **+566** | **−218** | **−255** | **+419** | **+993** | **−60** | **+6** | **+1151** | **+2601** |
| Round 1 | +522 | −180 | −79 | +520 | +833 | −31 | +6 | +819 | +2410 |
| buy-and-hold (house baseline) | −686 | −18 | −312 | −869 | +650 | −62 | +238 | +872 | — |

**Trade-off, stated plainly.** Round 2 gives back $101 on the real dev
window (+419 vs +520) and runs a deeper worst drawdown (5.84% vs 3.67%),
because in a sustained down market the held losers keep falling. It earns
the difference back in flat/up regimes (+332 on the synthetic up-market
full window) and, critically, it clears the buy-and-hold baseline in the up
market ($1151 vs $872) where round 1 did not ($819 vs $872) — and a prize
requires beating that baseline. The final window's regime is unknown, so
round 2 is the better bet on expected value (+$191 across the grid) and on
prize eligibility in the regime where eligibility is actually at risk.

## Why this beats the baselines

The house baselines are regime-fragile: mean-reversion baselines (macd-cci,
rsi-bollinger) collapse in up markets and momentum baselines collapse in down
markets. The final entry is regime-robust by construction: the contrarian
rotation wins the down/flat regimes the dev window shows, and the surge
trigger buys the up regime instead of fighting it — the only two regimes a
72h window can realistically show. The main residual risk is a bull trap: an
early +2.5% surge that reverses into a crash before the bar-24 rotation; in
the 8 test scenarios no such case occurred, and the rotation caps the
exposure to the first 24 bars.

## Notes for the submission round

- Repo name used in the README badges: **`makefun-oversold-bounce-solana`**
  (owner Europeowz). Create the GitHub repo with exactly this name, or update
  the rank/reward badge URLs in README.md to the actual repo name.
- `grade-local` reports "eligible: ranked yes, prize no (no_transcripts,
  cost_unpriced)" — expected: the session transcripts and usage rows are
  attached by the submission round, not this build. This entry was rebuilt in
  a single recorded Muse session (round 2); usage rows still need attaching.
- Round 2 is the current validated artifact (`main.ts` rewritten in-session
  2026-12-17, grade-local +418.67 on the dev window, byte-identical across
  two runs). Do not re-run the build; the submission round bundles, pushes
  and submits it as-is.
