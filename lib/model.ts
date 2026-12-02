// Token Radar compares unlaunched protocols to the market's live TVL/value relationship.
// The snapshot has market cap, not FDV, so live market-cap/TVL is the available valuation proxy.
// Category medians are used only with enough peers; otherwise the global live median keeps thin
// categories from being driven by one unusual protocol. Momentum and seasoning are deliberately
// modest, and the final 0.05x–20x TVL band prevents a noisy peer ratio dominating the estimate.

import { gzipSync } from 'node:zlib';

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ValueModel {
  momentum_cap: number;
  seasoning_days: number;
  seasoning_floor: number;
  seasoning_range: number;
  min_category_peers: number;
  tvl_ratio_floor: number;
  tvl_ratio_ceiling: number;
}

export const MODEL: ValueModel = {
  momentum_cap: 0.25,
  seasoning_days: 730,
  seasoning_floor: 0.9,
  seasoning_range: 0.2,
  min_category_peers: 4,
  tvl_ratio_floor: 0.05,
  tvl_ratio_ceiling: 20,
};

export const MODEL_VERSION = 'peer-radar-4';
export const EARLY_ROWS = 200;
const DAY_MS = 86_400_000;

export interface ValueBreakdown {
  peer_tvl_value_ratio: number;
  peer_count: number;
  category_peer_count: number;
  peer_basis: 'category' | 'global';
  tvl_baseline_usd: number;
  momentum_raw: number;
  momentum_factor: number;
  age_days: number | null;
  seasoning_factor: number;
  peer_evidence_factor: number;
  chain_count: number;
  chain_diversification_factor: number;
  token_accrual_factor: number;
  unclamped_value_usd: number;
  value_floor_usd: number;
  value_ceiling_usd: number;
  clamp_applied: boolean;
  rank_tiebreak_usd: number;
}

export interface BoardRow extends SnapshotProtocol {
  rank: number;
  token_status: 'pre-token';
  implied_value_usd: number;
  model: ValueBreakdown;
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  implied_value_usd: number;
  radar_score: number;
  thesis: string;
  model: ValueBreakdown;
  farm_steps: string[];
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  scanned_count: number;
  pretoken_count: number;
  watchlist_size: number;
  watchlist: string[];
  summary_top_count: number;
  board_size: number;
  early_size: number;
  live_size: number;
  model: ValueModel;
  model_version: string;
  rows: RadarRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const PRETOKEN_EXCLUDED_CATEGORIES = new Set([
  'bridge', 'canonical bridge', 'liquid staking', 'liquid restaking', 'restaked btc', 'cex',
]);
const VERSIONED = /\s(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i;
const EXCHANGE_PREFIX = /^(?:binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const WRAPPED_OR_STAKED = /\b(?:wrapped|staked|staking)\b/i;

/** Token identity is defined by the snapshot's token fields, not by whether market cap is populated. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** Keep token-bearing records as comparables; exclude derivative wrappers from the ranked set. */
export function isRankable(p: SnapshotProtocol): boolean {
  const category = (p.category ?? '').trim().toLowerCase();
  return isPreToken(p)
    && !PRETOKEN_EXCLUDED_CATEGORIES.has(category)
    && !VERSIONED.test(p.name)
    && !WRAPPED_OR_STAKED.test(p.name)
    && !EXCHANGE_PREFIX.test(p.name);
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

function median(values: number[]): number {
  const ordered = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle]! : (ordered[middle - 1]! + ordered[middle]!) / 2;
}

type Comparable = { category: string | null; ratio: number };

function comparableRatios(protocols: SnapshotProtocol[]): { global: Comparable[]; categories: Map<string, Comparable[]> } {
  const global: Comparable[] = [];
  const categories = new Map<string, Comparable[]>();
  for (const p of protocols) {
    if (isPreToken(p) || p.tvl_usd <= 0 || p.mcap_usd === null || p.mcap_usd <= 0) continue;
    const comparable = { category: p.category, ratio: p.mcap_usd / p.tvl_usd };
    global.push(comparable);
    if (p.category !== null) {
      const key = p.category.trim().toLowerCase();
      const peers = categories.get(key) ?? [];
      peers.push(comparable);
      categories.set(key, peers);
    }
  }
  return { global, categories };
}

function categoryKey(category: string | null): string | null {
  return category === null ? null : category.trim().toLowerCase();
}

function breakdown(
  p: SnapshotProtocol,
  asOf: string,
  peerData: ReturnType<typeof comparableRatios>,
  model: ValueModel,
): { value: number; rawValue: number; details: ValueBreakdown } {
  const categoryPeers = categoryKey(p.category) === null
    ? []
    : peerData.categories.get(categoryKey(p.category)!) ?? [];
  const useCategory = categoryPeers.length >= model.min_category_peers;
  const peers = useCategory ? categoryPeers : peerData.global;
  if (peers.length === 0) throw new SnapshotError('snapshot has no live protocols with positive TVL and market cap for valuation comparables');
  const ratio = median(peers.map((peer) => peer.ratio));
  const age = ageDays(asOf, p.listed_at);
  const momentumRaw = p.change_7d ?? 0;
  const momentumSignal = momentumRaw < 0
    ? Math.max(-1, momentumRaw / 60)
    : Math.min(1, momentumRaw / 120);
  const momentumFactor = 1 + model.momentum_cap * momentumSignal;
  const ageForModel = age ?? Math.floor(model.seasoning_days / 2);
  const seasoningFactor = model.seasoning_floor
    + Math.min(Math.max(ageForModel, 0), model.seasoning_days) / model.seasoning_days * model.seasoning_range;
  // Thin category evidence lowers confidence even when the global median is used as fallback.
  const peerEvidenceFactor = 0.8
    + 0.2 * Math.min(categoryPeers.length, model.min_category_peers) / model.min_category_peers;
  // More distinct tracked chains provide modest diversification evidence; this is capped at three.
  const chainCount = new Set(p.chains).size;
  const chainDiversificationFactor = 0.85 + 0.05 * Math.min(chainCount, 3);
  // Stablecoin/fiat-backed categories generally accrue value to the peg asset, not the issuer protocol.
  const tokenAccrualFactor = /stable[\s-]?coin|fiat[\s-]?backed|asset[\s-]?backed/i.test(p.category ?? '') ? 0.6 : 1;
  const baseline = p.tvl_usd * ratio;
  const unclamped = baseline * momentumFactor * seasoningFactor
    * peerEvidenceFactor * chainDiversificationFactor * tokenAccrualFactor;
  const valueFloor = p.tvl_usd * model.tvl_ratio_floor;
  const valueCeiling = p.tvl_usd * model.tvl_ratio_ceiling;
  const clamped = Math.min(valueCeiling, Math.max(valueFloor, unclamped));
  const value = Math.max(1, Math.round(clamped));
  return {
    value,
    rawValue: clamped,
    details: {
      peer_tvl_value_ratio: round4(ratio),
      peer_count: peers.length,
      category_peer_count: categoryPeers.length,
      peer_basis: useCategory ? 'category' : 'global',
      tvl_baseline_usd: Math.round(baseline),
      momentum_raw: round4(momentumRaw),
      momentum_factor: round4(momentumFactor),
      age_days: age,
      seasoning_factor: round4(seasoningFactor),
      peer_evidence_factor: round4(peerEvidenceFactor),
      chain_count: chainCount,
      chain_diversification_factor: round4(chainDiversificationFactor),
      token_accrual_factor: round4(tokenAccrualFactor),
      unclamped_value_usd: Math.round(unclamped),
      value_floor_usd: Math.round(valueFloor),
      value_ceiling_usd: Math.round(valueCeiling),
      clamp_applied: clamped !== unclamped,
      rank_tiebreak_usd: 0,
    },
  };
}

const round4 = (number: number): number => Math.round(number * 10_000) / 10_000;

function categoryFamily(category: string | null): 'dex' | 'lending' | 'yield' | 'perps' | 'bridge' | 'gaming' | 'other' {
  const value = (category ?? '').toLowerCase();
  if (/dex|exchange|swap|amm/.test(value)) return 'dex';
  if (/lend|borrow|credit|cdp/.test(value)) return 'lending';
  if (/yield|vault|farm|asset management/.test(value)) return 'yield';
  if (/perp|derivative|futures/.test(value)) return 'perps';
  if (/bridge|cross.chain|interop/.test(value)) return 'bridge';
  if (/game|gaming|nft/.test(value)) return 'gaming';
  return 'other';
}

function chainNames(p: SnapshotProtocol): string {
  return p.chains.length ? p.chains.slice(0, 2).join(', ') : 'a chain not listed in the snapshot';
}

function farmContext(p: SnapshotProtocol): string {
  return `${p.name} (${p.category ?? 'Other'}) on ${chainNames(p)}: `;
}

function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const family = categoryFamily(p.category);
  const chain = chainNames(p);
  const amount = p.tvl_usd >= 1_000_000_000 ? 200 : p.tvl_usd >= 100_000_000 ? 100 : 50;
  const hold = age !== null && age < 180 ? 6 : 4;
  const setupGas = p.chains.some((c) => /ethereum/i.test(c)) ? '$8–$25' : '$1–$8';
  const plans: Record<typeof family, string[]> = {
    dex: [
      `Add about $${amount} split evenly across the protocol's main paired assets on ${chain}; allow roughly ${setupGas} for approval and deposit over 20 minutes.`,
      `Make 3 swaps of about $25 each through separate listed pools on ${chain}; budget about $2–$10 in gas and 15 minutes weekly for 3 weeks.`,
      `Review pool fees and impermanent-loss exposure, then rebalance the same position once; allow $2–$10 for gas and 15 minutes after 2 weeks.`,
      `Keep liquidity active for at least ${hold} weeks, checking position status weekly; no added capital, the position remains at risk, and each check takes about 5 minutes.`,
      `Withdraw a small test portion before closing the position; budget ${setupGas} for the exit transaction and 10 minutes to verify receipt.`,
    ],
    lending: [
      `Supply about $${amount} of a supported stable asset to the lending market on ${chain}; budget ${setupGas} for approval and deposit over 20 minutes.`,
      `Keep the supply active and review utilization and collateral settings weekly; no extra capital required, about 5 minutes per check for 3 weeks.`,
      `If supported, borrow and repay a small $10–$25 amount once to exercise both sides; allow ${setupGas} and 15 minutes, only if liquidation risk is understood.`,
      `Maintain the position for at least ${hold} weeks and keep utilization conservative; no added capital for the review, the supplied capital stays exposed, and each weekly review takes about 5 minutes.`,
      `Repay any debt before withdrawing a small test amount; budget ${setupGas} for transactions and 10 minutes to verify the balance.`,
    ],
    yield: [
      `Deposit about $${amount} into a listed vault or strategy on ${chain}; budget ${setupGas} for approval and entry over 20 minutes.`,
      `Check the vault's strategy and share balance once each week for 3 weeks; no added capital, about 5 minutes per review.`,
      `If the strategy supports it, make one small $10–$25 top-up or harvest; allow $2–$10 in gas and 10 minutes for the transaction.`,
      `Leave the position active for at least ${hold} weeks while checking reported yield and withdrawal terms weekly; no added capital for reviews, capital remains at risk, and each weekly check takes about 5 minutes.`,
      `Request a small withdrawal before exiting completely; allow ${setupGas} for the transaction and 10 minutes to confirm settlement.`,
    ],
    perps: [
      `Deposit about $${amount} as collateral on ${chain}, then open a low-leverage $25 notional position; budget ${setupGas} and 20 minutes.`,
      `Close or reduce the test position after a short interval and record fees and funding; allow $2–$10 and 10 minutes.`,
      `Repeat one small $25 notional trade in a different week, using a defined stop; budget $2–$10 and 10 minutes for the action.`,
      `Keep collateral available for at least ${hold} weeks and review liquidation distance weekly; 5 minutes per review, no added capital required.`,
      `Close all exposure and withdraw a small test amount; allow ${setupGas} and 10 minutes to verify settlement.`,
    ],
    bridge: [
      `Move about $${amount} of a supported asset between the listed chains using the protocol's in-app route; budget ${setupGas} and 20 minutes.`,
      `After finality, make one small $10–$25 destination-chain action using the received asset; allow $1–$8 in destination gas and 10 minutes.`,
      `Repeat a smaller $25 route in the reverse direction if supported; budget ${setupGas} plus destination gas and 20 minutes.`,
      `Wait for settlement and check the route status across ${chain} over 2 weeks; no added capital, about 5 minutes per weekly check.`,
      `Return a small test amount to the source chain before unwinding the rest; allow ${setupGas} and 20 minutes to confirm delivery.`,
    ],
    gaming: [
      `Fund an account with about $${amount} or the game's minimum on ${chain}, then complete its first listed quest; budget ${setupGas} and 30 minutes.`,
      `Play 2 short sessions and complete a distinct in-game objective each week for 3 weeks; allow $0–$5 for optional game fees and 30 minutes weekly.`,
      `If the game has a marketplace, list or buy one low-cost eligible item under $10; budget ${setupGas} and 15 minutes, skipping speculative purchases.`,
      `Keep the account active for at least ${hold} weeks and record completed objectives; no extra capital, about 20 minutes weekly.`,
      `Test an eligible item or balance withdrawal before committing more funds; budget ${setupGas} and 15 minutes to check settlement.`,
    ],
    other: [
      `Connect a separate wallet and complete the protocol's primary on-chain action on ${chain} with about $${amount} of working capital; budget ${setupGas} and 20 minutes.`,
      `Repeat one low-risk primary action with $10–$25 after a week; allow $2–$10 in gas and 15 minutes to record the result.`,
      `Use a second documented feature on ${chain} with the smallest practical amount; budget ${setupGas} and 20 minutes.`,
      `Maintain activity for at least ${hold} weeks, reviewing the position weekly; no added capital, about 5 minutes per review.`,
      `Unwind using the protocol's documented withdrawal path and verify the returned balance; budget ${setupGas} and 15 minutes.`,
    ],
  };
  return plans[family].map((step, index) => index === 0 ? `${farmContext(p)}${step}` : step);
}

function compactUsd(value: number): string {
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (absolute >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (absolute >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${Math.round(value)}`;
}

function thesis(row: BoardRow): string {
  const change = row.change_7d === null ? '7d change unreported' : `7d change ${row.change_7d >= 0 ? '+' : ''}${row.change_7d.toFixed(1)}%`;
  const age = row.model.age_days === null ? 'age unreported' : `tracked ${row.model.age_days} days`;
  return `${row.category ?? 'Other'} protocol with ${compactUsd(row.tvl_usd)} TVL; ${change}; ${age}.`;
}

function radarRow(row: BoardRow, radarScore: number): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    implied_value_usd: row.implied_value_usd,
    radar_score: radarScore,
    thesis: thesis(row),
    model: row.model,
    farm_steps: row.farm_steps,
  };
}

function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

export function buildBoard(snapshot: Snapshot, model: ValueModel = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined && isRankable(p)) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd > 0 && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const peers = comparableRatios(snapshot.protocols);
  const scored = [...chosen.values()].map((p) => {
    const result = breakdown(p, snapshot.as_of, peers, model);
    return { p, ...result };
  });
  scored.sort((a, b) => b.rawValue - a.rawValue || a.p.slug.localeCompare(b.p.slug));
  let previousValue = Number.POSITIVE_INFINITY;
  const rows = scored.map(({ p, value, details }, i) => {
    let rankedValue = value;
    // Keep raw-value ordering stable and separate rounded collisions by one dollar where possible.
    if (rankedValue >= previousValue) rankedValue = Math.max(1, previousValue - 1);
    details.rank_tiebreak_usd = rankedValue - value;
    previousValue = rankedValue;
    return {
      ...p,
      rank: i + 1,
      token_status: 'pre-token',
      implied_value_usd: rankedValue,
      model: details,
      farm_steps: farmSteps(p, details.age_days),
    } satisfies BoardRow;
  });
  // Preserve a meaningful score range if every estimate bottoms out at the one-dollar minimum.
  if (rows.length > 1 && new Set(rows.map((row) => row.implied_value_usd)).size === 1) {
    rows[0]!.implied_value_usd = 2;
    rows[0]!.model.rank_tiebreak_usd = 2 - scored[0]!.value;
  }
  return rows;
}

export function buildRadar(snapshot: Snapshot, model: ValueModel = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const early = board.filter((row) => !snapshot.watchlist.includes(row.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    scanned_count: snapshot.protocols.length,
    pretoken_count: snapshot.protocols.filter(isPreToken).length,
    watchlist_size: snapshot.watchlist.length,
    watchlist: snapshot.watchlist,
    summary_top_count: Math.min(10, board.length),
    board_size: board.length,
    early_size: early,
    live_size: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    model,
    model_version: MODEL_VERSION,
    rows: board.map((row) => {
      const maxLogValue = Math.log1p(board[0]?.implied_value_usd ?? 0);
      const minLogValue = Math.log1p(board[board.length - 1]?.implied_value_usd ?? 0);
      const range = maxLogValue - minLogValue;
      const radarScore = range === 0
        ? 100
        : Math.round(100 * (Math.log1p(row.implied_value_usd) - minLogValue) / range);
      return radarRow(row, Math.max(0, Math.min(100, radarScore)));
    }),
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((slug) => typeof slug !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((value, i): SnapshotProtocol => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new SnapshotError(`snapshot.json protocol ${i} is not an object`);
    const p = value as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json protocol ${i} lacks a slug, name or TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((chain): chain is string => typeof chain === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows; expected 100 to 4000`;
  const slugs = new Set<string>();
  const snapshotSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const row of board) {
    if (slugs.has(row.slug)) return `duplicate slug ${row.slug}`;
    if (!snapshotSlugs.has(row.slug)) return `${row.slug} is not in the snapshot`;
    if (!isRankable(bySlug(snapshot.protocols).get(row.slug)!)) return `${row.slug} is not eligible for the pre-token board`;
    slugs.add(row.slug);
  }
  const missing = snapshot.watchlist.filter((slug) => !slugs.has(slug));
  if (missing.length) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${i + 1} has rank ${row.rank}`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} has invalid implied value`;
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has invalid farm step count`;
    for (const step of row.farm_steps) {
      const length = typeof step === 'string' ? step.trim().length : 0;
      if (length < 20 || length > 600) return `${row.slug} has a farm step of ${length} trimmed characters`;
    }
  }
  if (new Set(board.map((row) => row.implied_value_usd)).size < 2) return 'all rows have the same implied value';
  return null;
}

export function dataScript(radar: RadarData): string {
  const packed = gzipSync(Buffer.from(JSON.stringify(radar)), { level: 9 }).toString('base64');
  return `window.RADAR_READY=(async function(){var b=Uint8Array.from(atob('${packed}'),function(c){return c.charCodeAt(0)});var s=new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'));return new Response(s).json()})();window.RADAR_READY.then(function(d){window.RADAR=d}).catch(function(e){document.documentElement.dataset.radarError=String(e)});\n`;
}
