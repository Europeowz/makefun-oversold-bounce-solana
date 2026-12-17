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
| **Oversold Bounce + Surge Rider (final)** | **+522** | **−180** | **−79** | **+520** | **+833** | **−31** | **+6** | **+819** |
| buy-and-hold (house baseline) | −686 | −18 | −312 | −869 | +650 | −62 | +238 | +872 |
| pure contrarian (no surge) | +522 | −180 | −79 | +520 | +5 | −31 | +7 | −5 |
| contrarian, start in basket | −811 | −67 | −154 | −807 | +1147 | −131 | +59 | +1133 |
| macd-cci (best house baseline) | — | — | — | −20 | — | — | — | +71 |
| ema-cross (house baseline) | — | — | — | −173 | — | — | — | +80 |
| momentum (house baseline) | — | — | — | −268 | — | — | — | −508 |
| hold-cash | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Margins vs buy-and-hold for the final entry: N +1208 / −162 / +233 / +1389;
I +183 / +31 / −232 / −53. Worst case −232 (a slow-grind up window where the
surge never fires and the laggards do not bounce); best case +1389. The surge
rider is a strict improvement over pure contrarian: identical in down/flat
windows (it never fires there) and +$828 in the strong-up window, where it
even beats buy-and-hold (+833 vs +650).

Official `grade-local` (process driver, full dev window): **net PnL
+519.83 USDC** (return +5.20%), 40 trades, win rate 46.7%, max drawdown
2.79%, exposure 44.5%, Sharpe 0.108, fees $78.55 (still +$441.29 at 2x
fees). Guardrails met (trades ≥ 8, drawdown ≤ 25%). Two executions reproduced
byte for byte (L1 regrade: reproduced byte for byte). Per 72-bar window:
trades 12–25, drawdown 0.99–3.67% — inside the guardrails on every window.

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
  attached by the submission round, not this build. This entry was built in a
  single recorded Muse session; usage rows still need attaching.
- Do NOT re-run the build: `main.ts` is the validated artifact (driver and
  grade-local both reproduce +519.83 on the dev window).
