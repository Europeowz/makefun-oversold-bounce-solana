// Oversold Bounce + Surge Rider — round 2.
//
// Idea
// ----
// Hourly returns in this 7-asset Solana universe are strongly correlated
// (avg pairwise hourly-return correlation ~0.79 in the dev window), so picking
// winners adds little; the exploitable structure is 24h MEAN REVERSION: the
// assets with the worst trailing-24h return bounce next. Every 6 bars the bot
// holds the 3 worst 24h performers, each up to 25% of equity (the per-position
// weight cap).
//
// Round 2 changes the EXIT rule (the round-1 weakness). Round 1 sold a pick
// the moment it left the bottom 3 — often the very bar before it bounced,
// handing the bounce to the next holder and paying fees for the privilege.
// Round 2 sells a rotated-out pick only once it has actually started to
// bounce: its last-3-bar return must be positive. A laggard that has not
// bounced yet is still oversold, so the bot keeps holding it (and keeps its
// slot) until the bounce shows up. The cost is a deeper drawdown in a
// sustained down market, where losers are held longer; the payoff is a much
// bigger gain in flat and up markets, where the held losers recover instead
// of being sold at the bottom. On the 8-scenario practice grid this beats
// round 1 by +$191 in total (see BUILD.md) and, in the synthetic up market,
// clears the buy-and-hold baseline round 1 missed ($1151 vs $872), which is
// what prize eligibility turns on.
//
// The one failure mode of pure mean reversion is a strong up market, where the
// laggards do not bounce and buy-and-hold wins. So the bot starts in cash and
// watches the first 24 bars: if the equal-weight index surges >= 2.5% above its
// bar-0 level, it buys the whole basket immediately and rides the rally, then
// rotates into the contrarian picks at the next rebalance (topping held picks
// up to the full 25% stake). If no surge comes, it is pure contrarian.
//
// Execution notes
// ---------------
// - Sells are decided on a rebalance bar and their proceeds fund the buys on
//   the NEXT bar (a sell's proceeds never fund a same-reply buy), so buys
//   planned alongside sells are deferred one bar and cut to available cash.
// - A pick that is rotated out but has not bounced yet is NOT sold, so it
//   keeps occupying its slot: buys at that rebalance are limited by the room
//   left, and the held pick is topped up to the stake only if it is still a
//   wanted target. A held pick that is neither wanted nor bounced is simply
//   left alone until a later rebalance.
// - No stop-loss, no take-profit, no market filter: in the dev window every
//   added trigger cost more in whipsaws than it saved (re-tested in round 2:
//   take-profit +8%, trailing stops, crash freezes and drawdown guards all
//   scored worse on the 8-scenario grid).
// - Deterministic: no clock, no environment, no randomness. Node built-ins
//   only (the kit SDK in vendor/). Two runs produce byte-identical replies.

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

// ---- tuned constants (grid-searched on the kit's dev window; see BUILD.md) ----
const SYMS = ['FARTCOIN', 'JITOSOL', 'POPCAT', 'RAY', 'SOL', 'WETH', 'WIF'];
const LOOKBACK = 24;      // trailing bars for the mean-reversion ranking
const TOP_N = 3;          // hold the 3 worst trailing-24h performers
const REBAL_BARS = 6;     // rotate every 6 bars
const BOUNCE_BARS = 3;    // round 2: a rotated-out pick is sold only once its last-3-bar return is positive
const SURGE_BPS = 250;    // index surge vs bar-0 level that triggers the basket buy
const SURGE_BARS = 24;    // only watch for the surge in the first 24 bars
const MAX_SLIP = 100;     // max slippage, bps (matches the house baselines)
const MAX_POSITIONS = 7;  // one slot per universe asset

// ---- per-symbol close history (numbers, for the ranking and the index) ----
const closes = new Map<string, number[]>();
function getCloses(s: string): number[] {
  let x = closes.get(s);
  if (!x) { x = []; closes.set(s, x); }
  return x;
}

// ---- equal-weight normalized index (1.0 at bar 0) ----
const indexCloses: number[] = [];
function pushIndex(): void {
  let sum = 0;
  let n = 0;
  for (const sym of SYMS) {
    const c = getCloses(sym);
    if (c.length === 0) continue;
    const first = c[0];
    if (first > 0) { sum += c[c.length - 1] / first; n++; }
  }
  if (n > 0) indexCloses.push(sum / n);
}

// ---- state that persists across batches ----
let phase: 'cash' | 'basket' = 'cash';   // 'basket' once the surge buy has fired
let pendingBuys: BuyInput[] = [];        // buys planned with sells, executed next bar

/** Stake per position: equity / slots, capped at the 25% per-position weight. */
function stakeFor(state: BarsState, slots: number): bigint {
  const { caps, fees } = state.hello;
  const n = Math.min(slots, state.hello.symbols.length, caps.max_open_positions);
  const stake = state.equity / BigInt(n);
  const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
  const s = stake < byWeight ? stake : byWeight;
  return s < BigInt(fees.min_notional_quote_units) ? 0n : s;
}

/** Round 2: has the symbol started bouncing? Its last-BOUNCE_BARS-bar return is positive. */
function hasBounced(sym: string): boolean {
  const c = getCloses(sym);
  return c.length > BOUNCE_BARS && c[c.length - 1] > c[c.length - 1 - BOUNCE_BARS];
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) getCloses(bar.symbol).push(Number(bar.c));
    pushIndex();
    if (state.warmingUp) return [];

    const { caps } = state.hello;
    const sells: { side: 'sell'; symbol: string; qty: bigint; max_slippage_bps: number }[] = [];
    const buys: BuyInput[] = [];

    // Buy a list of symbols at the stake size, cut to available cash.
    // Room counts open positions as they stand: sells decided this bar only
    // free their slots when they fill next bar, so they do not add room here.
    const buyList = (symbols: string[], slots: number) => {
      const room = Math.min(MAX_POSITIONS, caps.max_open_positions) - state.positions.size;
      let cash = state.cash;
      for (const symbol of symbols.slice(0, Math.max(0, room))) {
        let slice = stakeFor(state, slots);
        if (cash < slice) slice = cash;
        if (slice === 0n) break;
        buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIP });
        cash -= slice;
      }
    };

    // Buys planned alongside sells, executed on the next bar once the sell
    // proceeds have landed; cut to the cash actually available then.
    const flushPendingBuys = () => {
      if (pendingBuys.length === 0) return;
      const pb = pendingBuys;
      pendingBuys = [];
      let cash = state.cash;
      for (const b of pb) {
        if (cash < b.notional_quote_units) b.notional_quote_units = cash;
        if (b.notional_quote_units === 0n) continue;
        buys.push(b);
        cash -= b.notional_quote_units;
      }
    };

    // ---- surge watch: ride an early rally before rotating into the bounce ----
    if (phase === 'cash' && state.seq < SURGE_BARS) {
      const idx0 = indexCloses[0];
      const idx = indexCloses[indexCloses.length - 1];
      if (idx0 !== undefined && idx > idx0 * (1 + SURGE_BPS / 10000)) {
        const missing = SYMS.filter((s) => !state.positions.has(s) && state.close(s) !== null);
        buyList(missing, 7);
        phase = 'basket';
      }
    }

    // ---- contrarian rotation every REBAL_BARS bars ----
    if (state.seq % REBAL_BARS === 0) {
      const ranked: { sym: string; r: number }[] = [];
      for (const sym of SYMS) {
        const c = getCloses(sym);
        if (c.length > LOOKBACK) {
          ranked.push({ sym, r: c[c.length - 1] / c[c.length - 1 - LOOKBACK] });
        }
      }
      ranked.sort((a, b) => a.r - b.r); // worst 24h return first
      if (ranked.length > 0) {
        const want = ranked.slice(0, TOP_N).map((x) => x.sym);
        // Round 2 exit rule: a rotated-out pick is sold only once it has
        // started bouncing (last-3-bar return positive). One that has not
        // bounced yet is still oversold — keep holding it and its slot.
        for (const [symbol, held] of state.positions) {
          if (!want.includes(symbol) && hasBounced(symbol)) {
            sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIP });
          }
        }
        // Buys: a full stake for new targets; top up held targets to the stake.
        // Room is the open-position headroom as it stands this bar.
        const planned: BuyInput[] = [];
        const room = Math.min(MAX_POSITIONS, caps.max_open_positions) - state.positions.size;
        for (const symbol of want) {
          if (planned.length >= Math.max(0, room)) break;
          if (state.close(symbol) === null) continue;
          const stake = stakeFor(state, TOP_N);
          const held = state.positions.get(symbol);
          const cur = held ? state.value(symbol, held.qty) : 0n;
          const amount = stake - cur;
          if (amount <= 0n) continue;
          if (amount < BigInt(state.hello.fees.min_notional_quote_units)) continue;
          planned.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIP });
        }
        if (sells.length > 0) {
          pendingBuys = planned; // sell proceeds fund these next bar
        } else {
          let cash = state.cash;
          for (const b of planned) {
            if (cash < b.notional_quote_units) b.notional_quote_units = cash;
            if (b.notional_quote_units === 0n) continue;
            buys.push(b);
            cash -= b.notional_quote_units;
          }
        }
      }
    } else {
      flushPendingBuys();
    }

    const orders: OrderInput[] = [...sells.slice(0, caps.max_orders_per_bar)];
    for (const b of buys) {
      if (orders.length >= caps.max_orders_per_bar) break;
      orders.push(b);
    }
    return orders;
  },
});
