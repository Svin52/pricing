import { DPSolution, PlayerKey, ScenarioData, StrategyId, StrategyMeta, StrategyState } from './types';
import { rint } from './demand';

export type PolicyFn = (state: StrategyState, sc: ScenarioData) => number;

export const STRATEGIES: StrategyMeta[] = [
  {
    id: 'dp_nash',
    name: 'DP (Nash)',
    shortName: 'DP (Nash)',
    category: 'Равновесие',
    description: 'Точное подыгровое равновесие Нэша, найденное обратной индукцией.',
  },
  {
    id: 'myopic_1step',
    name: 'Myopic 1-Step',
    shortName: 'Myopic 1',
    category: 'Жадный поиск',
    description: 'Жадная максимизация ожидаемой выручки за один текущий период.',
  },
  {
    id: 'myopic_2step',
    name: 'Myopic 2-Step',
    shortName: 'Myopic 2',
    category: 'Жадный поиск',
    description: 'Максимизация выручки на 2 периода вперёд при неизменной цене соперника.',
  },
  {
    id: 'target_pace',
    name: 'Target Pace',
    shortName: 'Target Pace',
    category: 'Темп и фазы',
    description: 'Поддержание равномерного темпа распродажи кресел до вылета.',
  },
  {
    id: 's_curve',
    name: 'S-Curve',
    shortName: 'S-Curve',
    category: 'Темп и фазы',
    description: 'Трёхфазная стратегия: премиум (<30%), темп (30–75%), распродажа (≥75%).',
  },
  {
    id: 'undercut',
    name: 'Undercut',
    shortName: 'Undercut',
    category: 'Реактивные',
    description: 'Ставит цену на 1 уровень ниже соперника с полом в нижней шестой сетки.',
  },
  {
    id: 'tit_for_tat',
    name: 'Tit-for-Tat',
    shortName: 'Tit-for-Tat',
    category: 'Реактивные',
    description: 'Зеркально повторяет текущую цену соперника (пока он на рынке).',
  },
  {
    id: 'shadow_price',
    name: 'Shadow Price',
    shortName: 'Shadow Price',
    category: 'Игровые',
    description: 'Ориентируется на теневую стоимость кресла с учётом фактора дефицита.',
  },
  {
    id: 'stackelberg_1ply',
    name: 'Stackelberg 1-Ply',
    shortName: 'Stackelberg',
    category: 'Игровые',
    description: 'Прогноз на 2 периода с учётом жадного ответа соперника на следующем шаге.',
  },
];

export const STRATEGY_MAP: Record<StrategyId, StrategyMeta> = Object.fromEntries(
  STRATEGIES.map((s) => [s.id, s])
) as Record<StrategyId, StrategyMeta>;

/* ------------------------------------------------------------ участники */

/** Стратегия участника: "dp_nash#2" → "dp_nash" */
export function strategyOf(key: PlayerKey): StrategyId {
  return key.split('#')[0] as StrategyId;
}

/** Имя участника для таблиц: "DP (Nash) #2" */
export function playerName(key: PlayerKey, short = false): string {
  const meta = STRATEGY_MAP[strategyOf(key)];
  const base = meta ? (short ? meta.shortName : meta.name) : key;
  const copy = key.split('#')[1];
  return copy ? `${base} #${copy}` : base;
}

/**
 * Приводит список участников к виду: одна копия стратегии — "id",
 * несколько — "id#1", "id#2", … (в порядке появления). Порядок STRATEGIES сохраняется.
 */
export function normalizePlayers(players: PlayerKey[]): PlayerKey[] {
  const counts = new Map<StrategyId, number>();
  for (const p of players) {
    const id = strategyOf(p);
    if (id in STRATEGY_MAP) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const out: PlayerKey[] = [];
  for (const s of STRATEGIES) {
    const n = counts.get(s.id) ?? 0;
    if (n === 1) out.push(s.id);
    for (let i = 1; n > 1 && i <= n; i++) out.push(`${s.id}#${i}`);
  }
  return out;
}

/** Сколько раз стратегия выставлена */
export function copiesOf(players: PlayerKey[], id: StrategyId): number {
  return players.filter((p) => strategyOf(p) === id).length;
}

function expectedDemandPair(
  sc: ScenarioData,
  period: number,
  player: 'A' | 'B',
  myLevel: number,
  oppLevel: number,
  oppSeats: number
): [number, number] {
  const K = sc.nLevels;
  if (oppSeats <= 0 || oppLevel < 0) {
    const dMy = player === 'A' ? sc.monoA[period * K + myLevel] : sc.monoB[period * K + myLevel];
    return [dMy, 0.0];
  }
  const baseKK = period * K * K;
  if (player === 'A') {
    const idx = baseKK + myLevel * K + oppLevel;
    return [sc.demandA[idx], sc.demandB[idx]];
  }
  const idx = baseKK + oppLevel * K + myLevel;
  return [sc.demandB[idx], sc.demandA[idx]];
}

function expectedMyDemand(state: StrategyState, sc: ScenarioData, myLevel: number, period?: number): number {
  const k = period === undefined ? state.period : period;
  return expectedDemandPair(sc, k, state.player, myLevel, state.oppLevel, state.oppSeats)[0];
}

export function createDPPolicy(sol: DPSolution): PolicyFn {
  const nB = sol.capacityB + 1;
  const K = sol.nLevels;
  const strideCB = K;
  const strideCA = nB * K;
  const sliceSize = (sol.capacityA + 1) * strideCA;

  return (state: StrategyState, sc: ScenarioData): number => {
    const ca = state.player === 'A' ? state.mySeats : state.oppSeats;
    const cb = state.player === 'A' ? state.oppSeats : state.mySeats;
    const oppLvl = state.oppLevel < 0 ? sc.startPriceIndex : state.oppLevel;
    const idx = state.period * sliceSize + ca * strideCA + cb * strideCB + oppLvl;
    const lvl = sol.policy[idx];
    return lvl >= 0 ? lvl : sc.startPriceIndex;
  };
}

export const heuristicMyopic1Step: PolicyFn = (state, sc) => {
  let bestIdx = 0;
  let bestProfit = -1.0;
  for (let idx = 0; idx < sc.nLevels; idx++) {
    const sold = Math.min(state.mySeats, expectedMyDemand(state, sc, idx));
    const profit = sold * sc.prices[idx];
    if (profit > bestProfit) {
      bestProfit = profit;
      bestIdx = idx;
    }
  }
  return bestIdx;
};

export const heuristicMyopic2Step: PolicyFn = (state, sc) => {
  let bestIdx = 0;
  let bestProfit = -1.0;
  const k = state.period;

  for (let idx = 0; idx < sc.nLevels; idx++) {
    const [d1, dOpp1] = expectedDemandPair(sc, k, state.player, idx, state.oppLevel, state.oppSeats);
    const sold1 = Math.min(state.mySeats, d1);
    const seatsLeft = state.mySeats - sold1;
    let profit = sold1 * sc.prices[idx];

    if (k + 1 < sc.nPeriods && seatsLeft > 0) {
      const oppLeft = Math.max(0.0, state.oppSeats - dOpp1);
      const [d2] = expectedDemandPair(sc, k + 1, state.player, idx, state.oppLevel, rint(oppLeft));
      const sold2 = Math.min(seatsLeft, d2);
      profit += sold2 * sc.prices[idx];
    }

    if (profit > bestProfit) {
      bestProfit = profit;
      bestIdx = idx;
    }
  }
  return bestIdx;
};

export const heuristicTargetPace: PolicyFn = (state, sc) => {
  const periodsLeft = Math.max(1, sc.nPeriods - state.period);
  const targetSales = state.mySeats / periodsLeft;

  let bestIdx = 0;
  let minDiff = Infinity;
  for (let idx = 0; idx < sc.nLevels; idx++) {
    const diff = Math.abs(expectedMyDemand(state, sc, idx) - targetSales);
    if (diff < minDiff) {
      minDiff = diff;
      bestIdx = idx;
    }
  }
  return bestIdx;
};

export const heuristicSCurve: PolicyFn = (state, sc) => {
  const progress = state.period / sc.nPeriods;
  const periodsLeft = Math.max(1, sc.nPeriods - state.period);

  if (progress < 0.3) {
    const minIdx = Math.min(sc.nLevels - 1, rint((sc.nLevels * 2) / 3));
    let bestIdx = minIdx;
    let bestProfit = -1.0;
    for (let idx = minIdx; idx < sc.nLevels; idx++) {
      const sold = Math.min(state.mySeats, expectedMyDemand(state, sc, idx));
      const profit = sold * sc.prices[idx];
      if (profit > bestProfit) {
        bestProfit = profit;
        bestIdx = idx;
      }
    }
    return bestIdx;
  }

  if (progress >= 0.75) {
    const targetSales = state.mySeats / periodsLeft;
    for (let idx = 0; idx < sc.nLevels; idx++) {
      if (expectedMyDemand(state, sc, idx) >= targetSales) {
        return idx;
      }
    }
    return 0;
  }

  return heuristicTargetPace(state, sc);
};

export const heuristicUndercut: PolicyFn = (state, sc) => {
  if (state.oppSeats <= 0 || state.oppLevel < 0) {
    return heuristicMyopic1Step(state, sc);
  }
  const floorIdx = Math.min(sc.nLevels - 1, Math.floor(sc.nLevels / 6));
  return Math.max(floorIdx, state.oppLevel - 1);
};

export const heuristicTitForTat: PolicyFn = (state, sc) => {
  if (state.oppSeats <= 0 || state.oppLevel < 0) {
    return heuristicMyopic1Step(state, sc);
  }
  return state.oppLevel;
};

export const heuristicShadowPrice: PolicyFn = (state, sc) => {
  const periodsLeft = Math.max(1, sc.nPeriods - state.period);
  const scarcity = periodsLeft / Math.max(1, state.mySeats);
  const medianPrice = sc.prices[Math.floor(sc.nLevels / 2)];
  const shadowValue = Math.min(sc.prices[sc.nLevels - 1] * 0.95, medianPrice * scarcity * 8.0);

  let bestIdx = sc.nLevels - 1;
  let bestUtility = -Infinity;
  for (let idx = 0; idx < sc.nLevels; idx++) {
    const netMargin = sc.prices[idx] - shadowValue;
    if (netMargin <= 0) continue;
    const sold = Math.min(state.mySeats, expectedMyDemand(state, sc, idx));
    const utility = sold * netMargin;
    if (utility > bestUtility) {
      bestUtility = utility;
      bestIdx = idx;
    }
  }
  return bestIdx;
};

export const heuristicStackelberg1Ply: PolicyFn = (state, sc) => {
  let bestIdx = 0;
  let bestProfit = -1.0;
  const k = state.period;

  for (let myIdx = 0; myIdx < sc.nLevels; myIdx++) {
    const [dMy1, dOpp1] = expectedDemandPair(sc, k, state.player, myIdx, state.oppLevel, state.oppSeats);
    const soldMy1 = Math.min(state.mySeats, dMy1);
    const soldOpp1 = Math.min(state.oppSeats, dOpp1);

    const myLeft = state.mySeats - soldMy1;
    const oppLeft = Math.max(0, rint(state.oppSeats - soldOpp1));
    let profit = soldMy1 * sc.prices[myIdx];

    if (k + 1 < sc.nPeriods && myLeft > 0) {
      let oppNextIdx = 0;
      if (oppLeft === 0) {
        oppNextIdx = -1;
      } else {
        let bestOppProfit = -1.0;
        const oppPlayer: 'A' | 'B' = state.player === 'A' ? 'B' : 'A';
        for (let candOpp = 0; candOpp < sc.nLevels; candOpp++) {
          const [dOpp2] = expectedDemandPair(sc, k + 1, oppPlayer, candOpp, myIdx, rint(myLeft));
          const oppP = Math.min(oppLeft, dOpp2) * sc.prices[candOpp];
          if (oppP > bestOppProfit) {
            bestOppProfit = oppP;
            oppNextIdx = candOpp;
          }
        }
      }
      const [dMy2] = expectedDemandPair(sc, k + 1, state.player, myIdx, oppNextIdx, oppLeft);
      profit += Math.min(myLeft, dMy2) * sc.prices[myIdx];
    }

    if (profit > bestProfit) {
      bestProfit = profit;
      bestIdx = myIdx;
    }
  }
  return bestIdx;
};

export function resolvePolicy(id: StrategyId, dpSol: DPSolution | null): PolicyFn {
  switch (id) {
    case 'dp_nash':
      if (!dpSol) throw new Error('DP solution is required for DP (Nash) strategy');
      return createDPPolicy(dpSol);
    case 'myopic_1step':
      return heuristicMyopic1Step;
    case 'myopic_2step':
      return heuristicMyopic2Step;
    case 'target_pace':
      return heuristicTargetPace;
    case 's_curve':
      return heuristicSCurve;
    case 'undercut':
      return heuristicUndercut;
    case 'tit_for_tat':
      return heuristicTitForTat;
    case 'shadow_price':
      return heuristicShadowPrice;
    case 'stackelberg_1ply':
      return heuristicStackelberg1Ply;
  }
}
