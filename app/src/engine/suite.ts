/**
 * Прогон набора сценариев: для каждого сценария решается ДП (если нужно),
 * разыгрываются все пары стратегий, проверяются ожидания из "expect".
 *
 * Один и тот же код вызывается из Web Worker (браузер) и из `npm run suite` (Node).
 */
import { STRATEGY_MAP } from './baselines';
import { buildScenarioData, hashScenarioConfig } from './demand';
import { describeSource } from './scenarioFile';
import { buildMatchResult, computeStandings, generateMatchPairs } from './simulate';
import { solveDP } from './solver';
import {
  CheckResult,
  DPSolution,
  MatchResult,
  RunLogEntry,
  ScenarioConfig,
  ScenarioRunInfo,
  StandingRow,
  StrategyId,
  TournamentOptions,
  TournamentResult,
} from './types';

export interface SuiteHooks {
  onProgress?: (p: SuiteProgress) => void;
  onLog?: (entry: RunLogEntry) => void;
}

export interface SuiteProgress {
  scenarioIndex: number;
  scenarioCount: number;
  phase: 'dp' | 'matches';
  done: number;
  total: number;
}

const dpCache = new Map<string, DPSolution>();
const MAX_CACHE_ENTRIES = 12;

export function getOrSolveDP(
  config: ScenarioConfig,
  onProgress?: (done: number, total: number) => void
): { sol: DPSolution; cached: boolean } {
  const hash = hashScenarioConfig(config);
  const existing = dpCache.get(hash);
  if (existing) return { sol: existing, cached: true };
  const sol = solveDP(buildScenarioData(config), hash, 1e-9, onProgress);
  if (dpCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = dpCache.keys().next().value;
    if (firstKey !== undefined) dpCache.delete(firstKey);
  }
  dpCache.set(hash, sol);
  return { sol, cached: false };
}

const fmt = (v: number) => Math.round(v).toLocaleString('ru-RU');

export function runSuite(
  scenarios: ScenarioConfig[],
  strategies: StrategyId[],
  options: TournamentOptions,
  hooks: SuiteHooks = {}
): TournamentResult {
  if (scenarios.length === 0) throw new Error('Не выбрано ни одного сценария');
  if (strategies.length < 2) throw new Error('Нужно минимум 2 стратегии');

  const t0 = performance.now();
  const log: RunLogEntry[] = [];
  const emit = (level: RunLogEntry['level'], text: string) => {
    const entry = { t: (performance.now() - t0) / 1000, level, text };
    log.push(entry);
    hooks.onLog?.(entry);
  };

  const pairs = generateMatchPairs(strategies, options.format, 1);
  const needsDP = strategies.includes('dp_nash');
  const matches: MatchResult[] = [];
  const scenarioInfo: ScenarioRunInfo[] = [];
  const checks: CheckResult[] = [];
  let matchIdx = 0;

  emit(
    'info',
    `Старт: ${scenarios.length} сцен., ${strategies.length} стратегий, ${pairs.length} пар на сценарий` +
      (scenarios.some((s) => s.mode === 'poisson') ? `, МК ${options.mcSims} партий` : '') +
      `, seed ${options.seed}`
  );

  scenarios.forEach((config, si) => {
    const round = si + 1;
    const data = buildScenarioData(config);
    emit(
      'info',
      `[${round}/${scenarios.length}] ${config.name} (${describeSource(config)}): ` +
        `цены ${fmt(config.priceMin)}–${fmt(config.priceMax)} ₽ (${data.nLevels} ур.), ` +
        `места ${data.capacityA}/${data.capacityB}, ${data.nPeriods} периодов, ` +
        (config.mode === 'exact' ? 'точный спрос' : 'пуассоновский спрос')
    );

    let dpSol: DPSolution | null = null;
    const info: ScenarioRunInfo = { dpSeconds: null, dpCached: false, dpExpectedA: null, dpExpectedB: null };
    if (needsDP) {
      const { sol, cached } = getOrSolveDP(config, (done, total) =>
        hooks.onProgress?.({ scenarioIndex: si, scenarioCount: scenarios.length, phase: 'dp', done, total })
      );
      dpSol = sol;
      info.dpSeconds = cached ? 0 : sol.seconds;
      info.dpCached = cached;
      info.dpExpectedA = sol.expectedRevA;
      info.dpExpectedB = sol.expectedRevB;
      emit(
        'info',
        `    ДП ${cached ? 'взято из кэша' : `решено за ${sol.seconds.toFixed(2)} с`}; ` +
          `равновесная выручка A ${fmt(sol.expectedRevA)} ₽, B ${fmt(sol.expectedRevB)} ₽`
      );
    }
    scenarioInfo.push(info);

    const scenarioMatches: MatchResult[] = [];
    pairs.forEach((pair, pi) => {
      const m = buildMatchResult(
        { strategyA: pair.strategyA, strategyB: pair.strategyB, round, totalRounds: scenarios.length },
        data,
        dpSol,
        options,
        matchIdx
      );
      matchIdx++;
      scenarioMatches.push(m);
      hooks.onProgress?.({
        scenarioIndex: si,
        scenarioCount: scenarios.length,
        phase: 'matches',
        done: pi + 1,
        total: pairs.length,
      });
    });
    matches.push(...scenarioMatches);

    const local = computeStandings(scenarioMatches, strategies, () => ({
      a: data.capacityA,
      b: data.capacityB,
    }));
    emit(
      'info',
      `    ${scenarioMatches.length} матчей; лидер: ${local[0].name} (${fmt(local[0].avgRevenue)} ₽ в среднем)`
    );

    for (const c of evaluateExpectations(config, si, scenarioMatches, local, strategies)) {
      checks.push(c);
      emit(c.status === 'pass' ? 'ok' : c.status === 'fail' ? 'fail' : 'warn', `    ${c.label}: ${c.detail}`);
    }
  });

  const standings = computeStandings(matches, strategies, (round) => {
    const sc = scenarios[round - 1];
    return { a: sc.capacityA, b: sc.capacityB };
  });

  const solved = scenarioInfo.filter((i) => i.dpExpectedA !== null);
  const dpSeconds = needsDP ? scenarioInfo.reduce((s, i) => s + (i.dpSeconds ?? 0), 0) : null;
  const avg = (key: 'dpExpectedA' | 'dpExpectedB') =>
    solved.length ? solved.reduce((s, i) => s + (i[key] ?? 0), 0) / solved.length : null;

  const failed = checks.filter((c) => c.status === 'fail').length;
  const passed = checks.filter((c) => c.status === 'pass').length;
  emit(
    failed ? 'fail' : 'ok',
    `Готово за ${((performance.now() - t0) / 1000).toFixed(2)} с: ${matches.length} матчей` +
      (checks.length ? `, проверки: ${passed} прошло, ${failed} не прошло` : ', проверок в сценариях нет')
  );

  const created = new Date();
  return {
    id: `run-${created.getTime()}`,
    createdAt: created.toISOString(),
    scenarioConfig: structuredClone(scenarios[0]),
    roundScenarios: scenarios.map((s) => structuredClone(s)),
    scenarioInfo,
    strategies: [...strategies],
    options: { ...options },
    dpSeconds,
    dpExpectedA: avg('dpExpectedA'),
    dpExpectedB: avg('dpExpectedB'),
    totalSeconds: (performance.now() - t0) / 1000,
    standings,
    matches,
    checks,
    log,
  };
}

/** Рейтинг внутри одного сценария (round = индекс + 1) */
export function scenarioStandings(result: TournamentResult, scenarioIndex: number): StandingRow[] {
  const sc = result.roundScenarios[scenarioIndex];
  const ms = result.matches.filter((m) => (m.round ?? 1) === scenarioIndex + 1);
  return computeStandings(ms, result.strategies, () => ({ a: sc.capacityA, b: sc.capacityB }));
}

/** Средняя выручка X и Y в их очных матчах (обе роли) */
export function headToHead(matches: MatchResult[], x: StrategyId, y: StrategyId) {
  let sumX = 0;
  let sumY = 0;
  let n = 0;
  for (const m of matches) {
    if (m.strategyA === x && m.strategyB === y) {
      sumX += m.revenueA;
      sumY += m.revenueB;
      n++;
    } else if (m.strategyA === y && m.strategyB === x) {
      sumX += m.revenueB;
      sumY += m.revenueA;
      n++;
    }
  }
  return n ? { x: sumX / n, y: sumY / n, n } : null;
}

function evaluateExpectations(
  config: ScenarioConfig,
  scenarioIndex: number,
  matches: MatchResult[],
  local: StandingRow[],
  strategies: StrategyId[]
): CheckResult[] {
  const exp = config.expect;
  if (!exp) return [];
  const out: CheckResult[] = [];
  const base = { scenarioIndex, scenarioName: config.name };
  const name = (id: StrategyId) => STRATEGY_MAP[id]?.name ?? id;

  if (exp.leader) {
    const label = `лидер = ${name(exp.leader)}`;
    if (!strategies.includes(exp.leader)) {
      out.push({ ...base, label, status: 'skip', detail: 'стратегия не участвует в прогоне' });
    } else {
      const ok = local[0].strategyId === exp.leader;
      const mine = local.find((r) => r.strategyId === exp.leader)!;
      out.push({
        ...base,
        label,
        status: ok ? 'pass' : 'fail',
        detail: ok
          ? `да, ${fmt(mine.avgRevenue)} ₽ в среднем`
          : `нет: место ${mine.rank}, лидер ${local[0].name} (${fmt(local[0].avgRevenue)} ₽ против ${fmt(mine.avgRevenue)} ₽)`,
      });
    }
  }

  for (const [x, y] of exp.beats ?? []) {
    const label = `${name(x)} обыгрывает ${name(y)}`;
    if (!strategies.includes(x) || !strategies.includes(y)) {
      out.push({ ...base, label, status: 'skip', detail: 'одна из стратегий не участвует в прогоне' });
      continue;
    }
    const h = headToHead(matches, x, y);
    if (!h) {
      out.push({ ...base, label, status: 'skip', detail: 'очных матчей нет' });
      continue;
    }
    const ok = h.x > h.y + 1e-6;
    out.push({
      ...base,
      label,
      status: ok ? 'pass' : 'fail',
      detail: `${fmt(h.x)} ₽ против ${fmt(h.y)} ₽ (матчей: ${h.n})`,
    });
  }
  return out;
}
