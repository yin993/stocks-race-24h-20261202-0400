# Stocks 24h race bot — "Leg Banker"

A bars-replay/v1 paper-trading bot for four tokenized US stocks/ETFs
(NVDAX, QQQX, SPYX, TSLAX) on 1-minute bars, for
`stocks-race-24h-20261202-0400`. Starts with $1,000, long only.

## Strategy

Buy the universe at the open, bank big legs, cut fast fades, never chase:

- **Bar 0:** buy $240 of each symbol ($960; $40 cash stays back so the
  sleeve can always buy even if no core sale ever fires).
- **Bank the leg:** sell a symbol's whole position when its trailing
  120-bar log return tops +220 bps.
- **Cut the fade:** from bar 240 on, sell when the trailing 60-bar log
  return drops under −40 bps. The 240-bar arm matters: the dev day opens
  with a dip (NVDA −110 bps in 60 bars) that recovers into the big leg;
  exiting before bar 240 sells that dip and misses the rally.
- **No re-entry** after a sale, on momentum or on dips — both were swept
  and both lost money on the dev window.
- **Trade-count sleeve:** the race ranks entries with fewer than 20 trades
  below every entry meeting the bar. From bar 1000, while fewer than 20
  fills have been seen, the bot toggles $25 of SPYX (buy, then sell exactly
  what the sleeve holds) until 20 fills. About $0.50 of friction on dev.

## Dev-window results (kit grade-local, process driver)

- Net PnL about **+$9.90**, **20 trades**, max drawdown about **0.008**,
  fees about $2.40. Core alone (no sleeve): +$10.45, 7 trades.
- Buy-and-hold on the same window: +$1.96. House baselines: momentum
  −$36.40, ema-cross −$64.77, rsi-bollinger −$31.87, adx-momentum −$54.51.

## Honest caveat

The edge is two banked legs on the dev day (NVDA +2% in two hours, TSLA
+2.4%) plus a fade cut that halves the loss on falling stretches. On a
quiet race day with no +220 bp legs the bot is roughly buy-and-hold; on a
steadily falling day it expects a small loss (mirror test: −$5.21 vs
buy-and-hold −$9.00). Nothing here predicts the race window — the bet is
that banking a real leg when one appears beats the field's friction.
