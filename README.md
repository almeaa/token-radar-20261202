# Token Radar

Token Radar is a static, offline dashboard for spotting pre-token protocols in a sealed protocol snapshot. It ranks the watchlist alongside strong below-floor candidates, explains each implied value, and gives each protocol a category-aware activity plan. The dashboard reads generated `data.js`; it does not make network requests.

## Value model

Protocols with a recorded token are never ranked. They are valuation comparables: for each live protocol with positive TVL and market cap, the model calculates market cap divided by TVL. The median ratio for the same category is used when that category has enough peers; otherwise, the global live median is used. Because the snapshot has market cap rather than fully diluted value, this is a comparable-based FDV proxy, not a quoted valuation.

The pre-token protocol's TVL multiplied by the peer ratio gives its baseline. Snapshot `change_7d` is measured in percentage points (for example, `12.5` means +12.5%), not as a fraction. It adjusts the baseline on a linear scale from -25% momentum at -60% change to +25% at +120% change, with changes beyond those bounds capped; time since `listed_at` supplies a modest seasoning premium, with an unknown date assigned the midpoint. Two evidence adjustments are disclosed per row: category peer coverage scales confidence from 0.8 to 1.0, and distinct tracked-chain count scales diversification from 0.85 to 1.0. Categories explicitly describing stablecoins, fiat-backed, or asset-backed products receive a 0.6 token-accrual factor because issuer value may accrue to the peg asset instead. The final estimate is bounded between 0.05 and 20 times TVL, with a deterministic one-dollar rank tie-break when rounded estimates collide. Every component is attached to the row for inspection.

The dashboard's 0–100 radar score is a log-scaled relative score derived from the implied value; it is not a probability. Each row also includes a short thesis generated from category, TVL, seven-day change, and tracked age. Names and categories identifying wrapped, staked, exchange, bridge, and versioned token products are excluded from ranking.

The board contains all eligible watchlist entries and up to 200 highest-TVL eligible pre-token candidates below the snapshot floor. Live-token records remain comparables only.

## Run

With Node 22 and a snapshot file:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

The program writes `board.json`, `data.js`, the static `dashboard/`, screenshots, and `dossier.json` beneath `out`. The screenshot-copy step expects three submission images in `screenshots/`.

## Board gate

The generated board has 100–4000 unique rows, each sourced from the snapshot, with ranks exactly `1..N`, positive integer implied values in non-increasing order, and 4–6 non-empty farm steps of 20–600 trimmed characters. Every snapshot watchlist slug must be present. The model rejects a board that misses these gate requirements.
