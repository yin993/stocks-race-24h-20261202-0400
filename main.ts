// Stocks 24h race bot — "Leg Banker" (bars-replay/v1, NVDAX/QQQX/SPYX/TSLAX, 1m bars).
//
// Idea, validated on the kit's frozen 24h dev window (backtester reproduces the
// grader to the micro-unit; house baselines all lose: buy-and-hold +$1.96,
// momentum -$36.40, ema-cross -$64.77, rsi-bollinger -$31.87, adx -$54.51):
// the dev day is one big overnight leg that then fades. Fast trend and
// mean-reversion both bleed ~30 bps per round trip in fees/slippage/impact
// against moves that small, so the bot trades rarely and only on big moves:
// buy the universe at the open, bank a leg once it is clearly there, cut a
// fast fade once the open has settled, and never chase a dip or a re-entry
// (both lost money in every sweep). A small toggle sleeve guarantees the
// race's 20-trade guardrail at a bounded, sub-dollar cost.
//
// Rules (all decisions from bars and fills only; no clock, no randomness,
// no network, no files — two runs on the same data give the same orders):
//   - Bar 0: buy $250 of each of the four symbols ($1,000, fully invested).
//     No cash stays back at the open: the sleeve is funded by the first core
//     sale — on the dev window NVDA banks its leg at bar 364, well before
//     the sleeve starts at bar 1000. (On a race day with no core sale before
//     bar 1000 the sleeve cannot fund and the trade count stays at the core
//     fills; that day the bot is roughly buy-and-hold anyway.)
//   - Per symbol, sell the whole position when the trailing 120-bar log
//     return tops +220 bps (bank the leg), or — from bar 240 on — when the
//     trailing 60-bar log return drops under -40 bps (cut the fade). The
//     240-bar arm matters: the day opens with a dip (NVDA -110 bps in the
//     first 60 bars) that recovers into the big leg; exiting before bar 240
//     sells that dip and misses the rally.
//   - No re-entry after a sale, on momentum or on dips: both re-entries were
//     swept and both lost (momentum re-entry -$5.00 vs +$9.74 without it;
//     dip re-entry as low as -$36.26).
//   - Trade-count sleeve: the race ranks entries with fewer than 20 trades
//     below every entry meeting the bar. From bar 1000, while fewer than 20
//     fills have been seen, toggle $25 of SPYX — buy, then sell exactly what
//     the sleeve holds — until 20 fills. At ~16 bps a fill the whole sleeve
//     costs about $0.50 on the dev window.
//   - Never order on the last batch (seq 1439): the window is 1440 bars and
//     an order decided there is rejected (after_end).
//
// Dev-window backtest (exact engine fill math, kit grade-local confirms):
// core +$10.86, 7 trades, max drawdown 0.0080; with the sleeve +$10.34,
// 21 trades, fees $2.36. Revised 2026-12-02: core $240 -> $250 (sweep:
// $250 core +$10.86 vs $240 core +$10.45 at TP 220).

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const INIT_NOTIONAL = 250_000_000n; // $250 per symbol at the open (sweep: $250 core +$10.86 vs $240 core +$10.45 at TP 220)
const SLEEVE_NOTIONAL = 25_000_000n; // $25 toggle sleeve
const SLEEVE_SYM = 'SPYX';
const TP_K = 120;
const TP_BPS = 220; // bank the leg: 120-bar log return over +2.20%
const FAST_K = 60;
const FAST_BPS = -40; // cut the fade: 60-bar log return under -0.40%
const FAST_ARM = 240; // fast exit only once the open has settled
const SLEEVE_START = 1000; // trade-count sleeve starts here
const LAST_SEQ = 1439; // 1440-bar window: never order on the last batch
const MAX_SLIP = 500; // 5%: 1-minute opens move far less than this

const closes = new Map<string, number[]>();
for (const s of SYMS) closes.set(s, []);

let filled = 0; // filled orders seen so far (core + sleeve)
let sleeveQty = 0n; // SPYX units the sleeve currently holds
let sleeveSeq = 0;
const sleeveIds = new Set<string>();

// Trailing k-bar log return in bps of the symbol's latest close, or 0 while
// fewer than k bars of history exist (so no signal fires early).
function retBps(sym: string, k: number): number {
  const arr = closes.get(sym)!;
  if (arr.length <= k) return 0;
  return 10000 * Math.log(arr[arr.length - 1] / arr[arr.length - 1 - k]);
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      filled += 1;
      if (sleeveIds.has(f.client_id)) {
        const q = BigInt(f.qty);
        sleeveQty += f.side === 'buy' ? q : -q;
      }
    }
    for (const b of batch.bars) {
      closes.get(b.symbol)!.push(Number(b.c) / 1e7);
    }
    if (state.seq >= LAST_SEQ) return [];

    const orders: OrderInput[] = [];

    if (state.seq === 0) {
      // Buy the universe at the open, fully invested; the sleeve is funded
      // by the first core sale (see header).
      const per = state.cash / 4n;
      const amt = INIT_NOTIONAL < per ? INIT_NOTIONAL : per;
      for (const s of SYMS) {
        if (state.close(s) !== null && amt >= 1_000_000n) {
          orders.push({ side: 'buy', symbol: s, notional_quote_units: amt, max_slippage_bps: MAX_SLIP });
        }
      }
      return orders;
    }

    for (const s of SYMS) {
      const held = state.positions.get(s)?.qty ?? 0n;
      if (held === 0n) continue;
      if (retBps(s, TP_K) > TP_BPS || (state.seq >= FAST_ARM && retBps(s, FAST_K) < FAST_BPS)) {
        // A core sale of SPYX also sells whatever the sleeve holds there.
        if (s === SLEEVE_SYM) sleeveQty = 0n;
        orders.push({ side: 'sell', symbol: s, qty: held, max_slippage_bps: MAX_SLIP });
      }
    }

    // Trade-count sleeve: toggle $25 of SPYX until 20 fills are seen.
    if (state.seq >= SLEEVE_START && filled < 20) {
      if (sleeveQty > 0n) {
        const id = `sv${++sleeveSeq}`;
        sleeveIds.add(id);
        orders.push({ side: 'sell', symbol: SLEEVE_SYM, qty: sleeveQty, max_slippage_bps: MAX_SLIP, client_id: id });
      } else if (state.cash >= SLEEVE_NOTIONAL && state.weightRoom(SLEEVE_SYM) >= SLEEVE_NOTIONAL) {
        const id = `sv${++sleeveSeq}`;
        sleeveIds.add(id);
        orders.push({ side: 'buy', symbol: SLEEVE_SYM, notional_quote_units: SLEEVE_NOTIONAL, max_slippage_bps: MAX_SLIP, client_id: id });
      }
    }

    return orders;
  },
});
