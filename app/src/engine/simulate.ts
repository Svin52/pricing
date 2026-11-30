import {
  DPSolution,
  MatchResult,
  MonteCarloSummary,
  ScenarioData,
  StandingRow,
  StepRecord,
  PlayerKey,
  TournamentOptions,
} from './types';
import { playerName, PolicyFn, resolvePolicy, strategyOf } from './baselines';
import { SeededRNG } from './rng';

function periodMeans(
  sc: ScenarioData,
  k: number,
  la: number,
  lb: number,
  ca: number,
  cb: number
): [number, number] {
  const K = sc.nLevels;
  const baseKK = k * K * K;
  const baseK = k * K;
  const da = cb > 0 ? sc.demandA[baseKK + la * K + lb] : sc.monoA[baseK + la];
  const db = ca > 0 ? sc.demandB[baseKK + la * K + lb] : sc.monoB[baseK + lb];
  return [da, db];
}

export function playSingleGame(
  fnA: PolicyFn,
  fnB: PolicyFn,
  sc: ScenarioData,
  seed: number
): StepRecord[] {
  const rng = new SeededRNG(seed);
  let ca = sc.capacityA;
  let cb = sc.capacityB;
  let la = sc.startPriceIndex;
  let lb = sc.startPriceIndex;
  let revA = 0.0;
  let revB = 0.0;

  const steps: StepRecord[] = [];

  for (let k = 0; k < sc.nPeriods; k++) {
    const prevLa = la;
    const prevLb = lb;
    let mover: '-' | 'A' | 'B' = '-';

    if (k >= 1) {
      mover = k % 2 === 1 ? 'A' : 'B';
      if (mover === 'A' && ca > 0) {
        const oppLvl = cb === 0 ? -1 : lb;
        la = fnA(
          {
            period: k,
            player: 'A',
            mySeats: ca,
            oppSeats: cb,
            myLevel: la,
            oppLevel: oppLvl,
            myRevenue: revA,
            oppRevenue: revB,
          },
          sc
        );
      } else if (mover === 'B' && cb > 0) {
        const oppLvl = ca === 0 ? -1 : la;
        lb = fnB(
          {
            period: k,
            player: 'B',
            mySeats: cb,
            oppSeats: ca,
            myLevel: lb,
            oppLevel: oppLvl,
            myRevenue: revB,
            oppRevenue: revA,
          },
          sc
        );
      }
    }

    let [da, db] = periodMeans(sc, k, la, lb, ca, cb);
    if (sc.mode === 'poisson') {
      da = rng.poisson(da);
      db = rng.poisson(db);
    }

    const sa = Math.min(Math.floor(da), ca);
    const sb = Math.min(Math.floor(db), cb);
    const pa = sc.prices[la];
    const pb = sc.prices[lb];
    const stepRevA = pa * sa;
    const stepRevB = pb * sb;
    revA += stepRevA;
    revB += stepRevB;

    steps.push({
      period: k,
      mover,
      levelA: la,
      levelB: lb,
      prevLevelA: prevLa,
      prevLevelB: prevLb,
      priceA: pa,
      priceB: pb,
      seatsA: ca,
      seatsB: cb,
      demandA: da,
      demandB: db,
      soldA: sa,
      soldB: sb,
      revenueA: stepRevA,
      revenueB: stepRevB,
      cumRevenueA: revA,
      cumRevenueB: revB,
    });

    ca -= sa;
    cb -= sb;
  }

  return steps;
}

export function runMonteCarlo(
  fnA: PolicyFn,
  fnB: PolicyFn,
  sc: ScenarioData,
  nSims: number,
  seed: number
): MonteCarloSummary {
  const masterRng = new SeededRNG(seed);
  const revsA = new Float64Array(nSims);
  const revsB = new Float64Array(nSims);
  let sumA = 0;
  let sumB = 0;
  let sumLeftA = 0;
  let sumLeftB = 0;
  let winsA = 0;
  let winsB = 0;
  let draws = 0;

  for (let i = 0; i < nSims; i++) {
    const simSeed = (masterRng.nextInt(0x7fffffff) || 1);
    const steps = playSingleGame(fnA, fnB, sc, simSeed);
    const last = steps[steps.length - 1];
    const rA = last ? last.cumRevenueA : 0;
    const rB = last ? last.cumRevenueB : 0;
    const lA = last ? last.seatsA - last.soldA : sc.capacityA;
    const lB = last ? last.seatsB - last.soldB : sc.capacityB;

    revsA[i] = rA;
    revsB[i] = rB;
    sumA += rA;
    sumB += rB;
    sumLeftA += lA;
    sumLeftB += lB;

    if (rA > rB + 1e-6) winsA++;
    else if (rB > rA + 1e-6) winsB++;
    else draws++;
  }

  const meanA = sumA / nSims;
  const meanB = sumB / nSims;
  let varA = 0;
  let varB = 0;
  if (nSims > 1) {
    for (let i = 0; i < nSims; i++) {
      const da = revsA[i] - meanA;
      const db = revsB[i] - meanB;
      varA += da * da;
      varB += db * db;
    }
    varA /= nSims - 1;
    varB /= nSims - 1;
  }

  return {
    nSims,
    meanA,
    meanB,
    seA: nSims > 1 ? Math.sqrt(varA / nSims) : 0,
    seB: nSims > 1 ? Math.sqrt(varB / nSims) : 0,
    avgLeftA: sumLeftA / nSims,
    avgLeftB: sumLeftB / nSims,
    winRateA: winsA / nSims,
    winRateB: winsB / nSims,
    drawRate: draws / nSims,
  };
}

export interface ScheduledMatch {
  strategyA: PlayerKey;
  strategyB: PlayerKey;
  round: number;
  totalRounds: number;
}

export function generateMatchPairs(
  strategies: PlayerKey[],
  format: TournamentOptions['format'],
  matchesPerPair = 1
): ScheduledMatch[] {
  const totalRounds = Math.max(1, Math.round(matchesPerPair));
  const pairs: Array<[PlayerKey, PlayerKey]> = [];
  if (format === 'unique_pairs') {
    for (let i = 0; i < strategies.length; i++) {
      for (let j = i + 1; j < strategies.length; j++) {
        pairs.push([strategies[i], strategies[j]]);
      }
    }
  } else {
    for (let i = 0; i < strategies.length; i++) {
      for (let j = 0; j < strategies.length; j++) {
        if (i !== j) {
          pairs.push([strategies[i], strategies[j]]);
        }
      }
    }
  }

  const schedule: ScheduledMatch[] = [];
  for (const [strategyA, strategyB] of pairs) {
    for (let round = 1; round <= totalRounds; round++) {
      schedule.push({ strategyA, strategyB, round, totalRounds });
    }
  }
  return schedule;
}

export function buildMatchResult(
  scheduled: ScheduledMatch,
  sc: ScenarioData,
  dpSol: DPSolution | null,
  options: TournamentOptions,
  matchIndex: number
): MatchResult {
  const { strategyA, strategyB, round, totalRounds } = scheduled;
  const fnA = resolvePolicy(strategyOf(strategyA), dpSol);
  const fnB = resolvePolicy(strategyOf(strategyB), dpSol);
  const matchSeed = options.seed + matchIndex * 1009;

  const steps = playSingleGame(fnA, fnB, sc, matchSeed);
  const last = steps[steps.length - 1];
  const sampleRevenueA = last ? last.cumRevenueA : 0;
  const sampleRevenueB = last ? last.cumRevenueB : 0;
  const soldA = steps.reduce((acc, s) => acc + s.soldA, 0);
  const soldB = steps.reduce((acc, s) => acc + s.soldB, 0);
  const leftA = sc.capacityA - soldA;
  const leftB = sc.capacityB - soldB;
  const avgPriceA = soldA > 0 ? sampleRevenueA / soldA : 0;
  const avgPriceB = soldB > 0 ? sampleRevenueB / soldB : 0;

  let mc: MonteCarloSummary | undefined;
  let revenueA = sampleRevenueA;
  let revenueB = sampleRevenueB;

  // Пуассоновский спрос: в рейтинг идёт среднее по mcSims партиям Монте-Карло,
  // а для графиков сохраняется одна конкретная партия (seed = matchSeed).
  if (sc.mode === 'poisson' && options.mcSims > 1) {
    mc = runMonteCarlo(fnA, fnB, sc, options.mcSims, matchSeed);
    revenueA = mc.meanA;
    revenueB = mc.meanB;
  }

  let winner: 'A' | 'B' | 'draw' = 'draw';
  if (revenueA > revenueB + 1e-6) winner = 'A';
  else if (revenueB > revenueA + 1e-6) winner = 'B';

  return {
    id: `${strategyA}__vs__${strategyB}__r${round}__${matchIndex}`,
    strategyA,
    strategyB,
    round,
    totalRounds,
    revenueA,
    revenueB,
    sampleRevenueA,
    sampleRevenueB,
    soldA,
    soldB,
    leftA,
    leftB,
    avgPriceA,
    avgPriceB,
    winner,
    seed: matchSeed,
    steps,
    mc,
  };
}

/** Сводная таблица по набору матчей. capacityOf(round) — места A/B в сценарии матча. */
export function computeStandings(
  matches: MatchResult[],
  strategies: PlayerKey[],
  capacityOf: (round: number) => { a: number; b: number }
): StandingRow[] {
  type Acc = {
    games: number;
    wins: number;
    draws: number;
    losses: number;
    totalRevenue: number;
    totalLeftover: number;
    totalCapacity: number;
    totalSold: number;
    totalSampleRev: number;
  };
  const acc = new Map<PlayerKey, Acc>();
  for (const id of strategies) {
    acc.set(id, {
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      totalRevenue: 0,
      totalLeftover: 0,
      totalCapacity: 0,
      totalSold: 0,
      totalSampleRev: 0,
    });
  }

  for (const m of matches) {
    const cap = capacityOf(m.round ?? 1);
    const sides: Array<['A' | 'B', PlayerKey, number, number, number, number, number]> = [
      ['A', m.strategyA, m.revenueA, m.mc ? m.mc.avgLeftA : m.leftA, cap.a, m.soldA, m.sampleRevenueA],
      ['B', m.strategyB, m.revenueB, m.mc ? m.mc.avgLeftB : m.leftB, cap.b, m.soldB, m.sampleRevenueB],
    ];
    for (const [side, id, rev, left, capacity, sold, sampleRev] of sides) {
      const a = acc.get(id);
      if (!a) continue;
      a.games += 1;
      a.totalRevenue += rev;
      a.totalLeftover += left;
      a.totalCapacity += capacity;
      a.totalSold += sold;
      a.totalSampleRev += sampleRev;
      if (m.winner === 'draw') a.draws += 1;
      else if (m.winner === side) a.wins += 1;
      else a.losses += 1;
    }
  }

  return strategies
    .map((id) => {
      const s = acc.get(id)!;
      const games = Math.max(1, s.games);
      const avgLoadFactor =
        s.totalCapacity > 0 ? ((s.totalCapacity - s.totalLeftover) / s.totalCapacity) * 100 : 0;
      return {
        rank: 0,
        strategyId: id,
        name: playerName(id),
        games: s.games,
        wins: s.wins,
        draws: s.draws,
        losses: s.losses,
        totalRevenue: s.totalRevenue,
        avgRevenue: s.totalRevenue / games,
        avgLeftover: s.totalLeftover / games,
        avgLoadFactor: Math.max(0, Math.min(100, avgLoadFactor)),
        avgSoldPrice: s.totalSold > 0 ? s.totalSampleRev / s.totalSold : 0,
      };
    })
    .sort((x, y) => y.avgRevenue - x.avgRevenue || y.wins - x.wins)
    .map((row, idx) => ({ ...row, rank: idx + 1 }));
}
