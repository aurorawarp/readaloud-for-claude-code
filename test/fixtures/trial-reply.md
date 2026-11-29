I ran the three backtests on the new burst filter. The live version still wins, but the gap is smaller than last week.

| Version | Win rate | Profit | Max drawdown |
|---|---|---|---|
| live v56 | 62 % | $1,240 | 8.1 % |
| burst filter A | 59 % | $1,105 | 7.4 % |
| burst filter B | 57 % | $980 | 6.9 % |

The filter lowers drawdown in both variants, so it does what it was meant to, but it costs profit. I changed the check in `server/rules/burst.ts`:

```ts
export function isBurst(c: Candle[], k = 3): boolean {
  const avg = c.slice(-20).reduce((s, x) => s + x.volume, 0) / 20;
  return c.at(-1)!.volume > k * avg;
}
```

The flow now looks like this:

```
candle ──► isBurst? ──yes──► skip short
              │
              no
              ▼
          Rule 3 check ──► entry
```

Should I keep variant A running in the dry-run for another week, or drop the filter?
