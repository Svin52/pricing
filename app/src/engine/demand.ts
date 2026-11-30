import {
  DemandMode,
  PeriodParam,
  ScenarioConfig,
  ScenarioData,
  StartPriceSpec,
  SyntheticGenOptions,
} from './types';
import { SeededRNG } from './rng';

/**
 * Banker's rounding (round half to even) matching numpy.rint().
 */
export function rint(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

export function buildPriceGrid(minPrice: number, maxPrice: number, nLevels: number): Float64Array {
  const K = Math.max(2, Math.round(nLevels));
  const prices = new Float64Array(K);
  const step = (maxPrice - minPrice) / (K - 1);
  for (let i = 0; i < K; i++) {
    prices[i] = minPrice + step * i;
  }
  return prices;
}

export function resolveStartPriceIndex(spec: StartPriceSpec, nLevels: number): number {
  if (spec === 'max') return nLevels - 1;
  if (spec === 'min') return 0;
  return Math.max(0, Math.min(nLevels - 1, Math.round(spec)));
}

/**
 * Multinomial Logit choice shares mirroring pricing/demand.py::mnl_shares
 */
export function mnlShares(
  prices: Float64Array,
  alphaA: number,
  alphaB: number,
  beta: number
): {
  qA: Float64Array;
  qB: Float64Array;
  qAMono: Float64Array;
  qBMono: Float64Array;
} {
  const K = prices.length;
  const uA = new Float64Array(K);
  const uB = new Float64Array(K);
  const qAMono = new Float64Array(K);
  const qBMono = new Float64Array(K);

  for (let i = 0; i < K; i++) {
    uA[i] = alphaA - beta * prices[i];
    uB[i] = alphaB - beta * prices[i];
    qAMono[i] = 1.0 / (1.0 + Math.exp(-uA[i]));
    qBMono[i] = 1.0 / (1.0 + Math.exp(-uB[i]));
  }

  const qA = new Float64Array(K * K);
  const qB = new Float64Array(K * K);
  for (let ia = 0; ia < K; ia++) {
    const ua = uA[ia];
    const row = ia * K;
    for (let ib = 0; ib < K; ib++) {
      const ub = uB[ib];
      const m = Math.max(0.0, ua, ub);
      const ea = Math.exp(ua - m);
      const eb = Math.exp(ub - m);
      const e0 = Math.exp(-m);
      const den = e0 + ea + eb;
      qA[row + ib] = ea / den;
      qB[row + ib] = eb / den;
    }
  }

  return { qA, qB, qAMono, qBMono };
}

export function buildScenarioData(config: ScenarioConfig): ScenarioData {
  const K = Math.max(2, Math.round(config.nLevels));
  const N = Math.max(1, Math.round(config.nPeriods));
  const prices = buildPriceGrid(config.priceMin, config.priceMax, K);
  const startPriceIndex = resolveStartPriceIndex(config.startPrice, K);

  const demandA = new Float64Array(N * K * K);
  const demandB = new Float64Array(N * K * K);
  const monoA = new Float64Array(N * K);
  const monoB = new Float64Array(N * K);

  const fallback = config.periods[config.periods.length - 1] ?? {
    arrivals: 8,
    alphaA: 4.5,
    alphaB: 4.2,
    beta: 0.0005,
  };

  for (let k = 0; k < N; k++) {
    const p = config.periods[k] ?? fallback;
    const lam = Math.max(0, p.arrivals);
    const { qA, qB, qAMono, qBMono } = mnlShares(prices, p.alphaA, p.alphaB, p.beta);
    const baseKK = k * K * K;
    const baseK = k * K;

    for (let ia = 0; ia < K; ia++) {
      const mA = lam * qAMono[ia];
      const mB = lam * qBMono[ia];
      monoA[baseK + ia] = config.mode === 'exact' ? rint(mA) : mA;
      monoB[baseK + ia] = config.mode === 'exact' ? rint(mB) : mB;

      const row = ia * K;
      for (let ib = 0; ib < K; ib++) {
        const dA = lam * qA[row + ib];
        const dB = lam * qB[row + ib];
        demandA[baseKK + row + ib] = config.mode === 'exact' ? rint(dA) : dA;
        demandB[baseKK + row + ib] = config.mode === 'exact' ? rint(dB) : dB;
      }
    }
  }

  // Apply manual overrides if any
  if (config.overrides) {
    for (const [key, val] of Object.entries(config.overrides.demandA)) {
      const [kStr, iaStr, ibStr] = key.split(':');
      const k = Number(kStr);
      const ia = Number(iaStr);
      const ib = Number(ibStr);
      if (k >= 0 && k < N && ia >= 0 && ia < K && ib >= 0 && ib < K && Number.isFinite(val)) {
        const v = Math.max(0, config.mode === 'exact' ? rint(val) : val);
        demandA[k * K * K + ia * K + ib] = v;
        if (ib === K - 1) monoA[k * K + ia] = v;
      }
    }
    for (const [key, val] of Object.entries(config.overrides.demandB)) {
      const [kStr, iaStr, ibStr] = key.split(':');
      const k = Number(kStr);
      const ia = Number(iaStr);
      const ib = Number(ibStr);
      if (k >= 0 && k < N && ia >= 0 && ia < K && ib >= 0 && ib < K && Number.isFinite(val)) {
        const v = Math.max(0, config.mode === 'exact' ? rint(val) : val);
        demandB[k * K * K + ia * K + ib] = v;
        if (ia === K - 1) monoB[k * K + ib] = v;
      }
    }
  }

  return {
    name: config.name,
    prices,
    nLevels: K,
    nPeriods: N,
    capacityA: Math.max(0, Math.round(config.capacityA)),
    capacityB: Math.max(0, Math.round(config.capacityB)),
    startPriceIndex,
    mode: config.mode,
    demandA,
    demandB,
    monoA,
    monoB,
  };
}

/** Deterministic string fingerprint for DP cache invalidation */
export function hashScenarioConfig(config: ScenarioConfig): string {
  return JSON.stringify({
    pMin: config.priceMin,
    pMax: config.priceMax,
    K: config.nLevels,
    cA: config.capacityA,
    cB: config.capacityB,
    N: config.nPeriods,
    sp: config.startPrice,
    mode: config.mode,
    periods: config.periods,
    overrides: config.overrides ?? null,
  });
}

export function makeUniformPeriods(
  nPeriods: number,
  arrivals: number,
  alphaA: number,
  alphaB: number,
  beta: number
): PeriodParam[] {
  return Array.from({ length: nPeriods }, () => ({ arrivals, alphaA, alphaB, beta }));
}

export function makeLinearPeriods(
  nPeriods: number,
  arrivalsStart: number,
  arrivalsEnd: number,
  alphaA: number,
  alphaB: number,
  betaStart: number,
  betaEnd: number
): PeriodParam[] {
  const denom = Math.max(1, nPeriods - 1);
  return Array.from({ length: nPeriods }, (_, k) => {
    const t = k / denom;
    return {
      arrivals: Number((arrivalsStart + (arrivalsEnd - arrivalsStart) * t).toFixed(2)),
      alphaA,
      alphaB,
      beta: Number((betaStart + (betaEnd - betaStart) * t).toFixed(6)),
    };
  });
}

export const DEFAULT_SYNTHETIC_GEN_OPTIONS: SyntheticGenOptions = {
  randomizePriceLevels: false,
  randomizeAsymmetricSeats: false,
};

/**
 * Случайный, но воспроизводимый сценарий: один и тот же seed всегда даёт одни и те же данные.
 * По умолчанию 24 уровня цен и одинаковое число мест, если не включены флаги genOptions.
 */
export function generateSyntheticScenario(
  mode: DemandMode,
  genOptions: SyntheticGenOptions,
  seed: number
): ScenarioConfig {
  const rng = new SeededRNG(seed);

  const nPeriods = 12 + rng.nextInt(9); // 12..20 periods
  const nLevels = genOptions.randomizePriceLevels
    ? 12 + rng.nextInt(17) // 12..28 levels
    : 24;
  const priceMin = (20 + rng.nextInt(21)) * 100; // 2000..4000
  const spread = (80 + rng.nextInt(91)) * 100; // 8000..17000
  const priceMax = priceMin + spread;

  const capacityA = 25 + rng.nextInt(36); // 25..60
  let capacityB = capacityA;
  if (genOptions.randomizeAsymmetricSeats) {
    capacityB = 25 + rng.nextInt(36);
    if (capacityB === capacityA) {
      capacityB = capacityA >= 55 ? capacityA - 6 : capacityA + 6;
    }
  }

  const baseAlphaA = Number((4.0 + rng.next() * 1.3).toFixed(2));
  const baseAlphaB = Number((3.8 + rng.next() * 1.3).toFixed(2));

  // Calibrate beta to the generated price scale so utilities span a meaningful choice range
  const midPrice = (priceMin + priceMax) / 2;
  const targetBeta = ((baseAlphaA + baseAlphaB) * 0.5) / midPrice;
  const betaStart = Number((targetBeta * (1.12 + rng.next() * 0.28)).toFixed(6));
  const betaEnd = Number((targetBeta * (0.62 + rng.next() * 0.25)).toFixed(6));

  // Calibrate average arrivals so total demand is roughly 0.9x..1.5x total seats
  const totalSeats = capacityA + capacityB;
  const avgArrivals = (totalSeats / nPeriods) * (1.15 + rng.next() * 0.55);

  const profileKind = rng.nextInt(3); // 0: ramp up, 1: wave/peak, 2: noisy steady
  const profileNames = ['Растущий спрос', 'Волновой спрос', 'Переменный поток'];
  const denom = Math.max(1, nPeriods - 1);

  const periods: PeriodParam[] = Array.from({ length: nPeriods }, (_, k) => {
    const t = k / denom;
    let mult = 1.0;
    if (profileKind === 0) {
      mult = 0.58 + 0.84 * t;
    } else if (profileKind === 1) {
      mult = 0.72 + 0.58 * Math.sin(t * Math.PI);
    } else {
      mult = 0.85 + 0.3 * t;
    }
    const noise = 0.88 + rng.next() * 0.24;
    const arrivals = Number(Math.max(1.5, avgArrivals * mult * noise).toFixed(2));
    const betaNoise = 0.96 + rng.next() * 0.08;
    const beta = Number(Math.max(0.00005, (betaStart + (betaEnd - betaStart) * t) * betaNoise).toFixed(6));
    return {
      arrivals,
      alphaA: baseAlphaA,
      alphaB: baseAlphaB,
      beta,
    };
  });

  return {
    id: `gen-${mode}-${seed}`,
    name: `Синтетика seed ${seed} · ${profileNames[profileKind]}`,
    source: { kind: 'generated', seed },
    priceMin,
    priceMax,
    nLevels,
    capacityA,
    capacityB,
    nPeriods,
    startPrice: 'max',
    mode,
    periods,
  };
}
