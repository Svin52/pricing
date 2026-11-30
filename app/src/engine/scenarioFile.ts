/**
 * Чтение и запись сценариев в JSON-формате Python-пакета `pricing`
 * (тот же формат, что experiments/base.json — см. docs/solver.md).
 *
 * Дополнительно поддерживается ключ "expect" — ожидания для автопроверки
 * (Python его просто игнорирует), и "overrides" — ручные правки ячеек спроса
 * (тоже только для приложения).
 */
import { makeUniformPeriods } from './demand';
import { STRATEGY_MAP } from './baselines';
import { Expectations, PeriodParam, ScenarioConfig, StrategyId } from './types';

/** Сценарий → JSON-объект в формате Python-пакета */
export function scenarioToJson(config: ScenarioConfig) {
  const allSame = <T,>(arr: T[]) => arr.every((v) => v === arr[0]);
  const arrivals = config.periods.map((p) => p.arrivals);
  const alphaA = config.periods.map((p) => p.alphaA);
  const alphaB = config.periods.map((p) => p.alphaB);
  const beta = config.periods.map((p) => p.beta);

  return {
    name: config.name,
    prices: { min: config.priceMin, max: config.priceMax, levels: config.nLevels },
    capacity: { A: config.capacityA, B: config.capacityB },
    periods: config.nPeriods,
    start_price: config.startPrice,
    demand: {
      type: 'mnl',
      mode: config.mode,
      arrivals: allSame(arrivals) ? arrivals[0] : arrivals,
      alpha: {
        A: allSame(alphaA) ? alphaA[0] : alphaA,
        B: allSame(alphaB) ? alphaB[0] : alphaB,
      },
      beta: allSame(beta) ? beta[0] : beta,
    },
    ...(config.expect && (config.expect.leader || config.expect.beats?.length)
      ? { expect: config.expect }
      : {}),
    ...(config.overrides ? { overrides: config.overrides } : {}),
  };
}

function parseExpect(raw: unknown, where: string): Expectations | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') throw new Error(`${where}: "expect" должен быть объектом`);
  const obj = raw as Record<string, unknown>;
  const checkId = (v: unknown): StrategyId => {
    if (typeof v !== 'string' || !(v in STRATEGY_MAP)) {
      throw new Error(
        `${where}: неизвестная стратегия ${JSON.stringify(v)} в "expect". Допустимо: ${Object.keys(STRATEGY_MAP).join(', ')}`
      );
    }
    return v as StrategyId;
  };
  const out: Expectations = {};
  if (obj.leader !== undefined) out.leader = checkId(obj.leader);
  if (obj.beats !== undefined) {
    if (!Array.isArray(obj.beats)) throw new Error(`${where}: "expect.beats" — список пар`);
    out.beats = obj.beats.map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2) {
        throw new Error(`${where}: каждая запись "expect.beats" — пара ["кто", "кого"]`);
      }
      return [checkId(pair[0]), checkId(pair[1])] as [StrategyId, StrategyId];
    });
  }
  return out;
}

/**
 * JSON (Python-формат или старый экспорт AeroNash) → сценарий.
 * `path` — имя файла, используется для id, источника и сообщений об ошибках.
 */
export function parseScenarioJson(raw: unknown, path?: string): ScenarioConfig {
  const where = path ?? 'сценарий';
  if (!raw || typeof raw !== 'object') {
    throw new Error(`${where}: некорректный JSON сценария`);
  }
  const obj = raw as Record<string, unknown>;
  const source = path ? ({ kind: 'file', path } as const) : ({ kind: 'manual' } as const);
  const id = path ? `file:${path}` : `import-${Date.now()}`;

  // Старый экспорт AeroNash (поля приложения как есть)
  if (Array.isArray(obj.periods) && typeof obj.priceMin === 'number') {
    const cfg = obj as unknown as ScenarioConfig;
    return { ...cfg, id, source, expect: parseExpect(obj.expect, where) };
  }

  const pricesSpec = obj.prices as Record<string, number> | number[] | undefined;
  if (!pricesSpec) throw new Error(`${where}: нет ключа "prices"`);
  let priceMin: number;
  let priceMax: number;
  let nLevels: number;
  if (Array.isArray(pricesSpec)) {
    // Явный список цен приложение не умеет хранить — берём равномерную сетку по краям
    if (pricesSpec.length < 2) throw new Error(`${where}: в "prices" нужно хотя бы 2 цены`);
    priceMin = Number(pricesSpec[0]);
    priceMax = Number(pricesSpec[pricesSpec.length - 1]);
    nLevels = pricesSpec.length;
  } else {
    priceMin = Number(pricesSpec.min);
    priceMax = Number(pricesSpec.max);
    nLevels = Number(pricesSpec.levels ?? 24);
  }
  if (!(priceMax > priceMin)) throw new Error(`${where}: prices.max должен быть больше prices.min`);

  const capSpec = obj.capacity as { A?: number; B?: number } | number | undefined;
  if (capSpec === undefined) throw new Error(`${where}: нет ключа "capacity"`);
  const capacityA = typeof capSpec === 'number' ? capSpec : Number(capSpec.A);
  const capacityB = typeof capSpec === 'number' ? capSpec : Number(capSpec.B);

  const demandSpec = (obj.demand ?? {}) as Record<string, unknown>;
  if (demandSpec.type === 'table') {
    throw new Error(`${where}: спрос из таблицы .npz (demand.type = "table") приложение не поддерживает`);
  }
  if (demandSpec.type !== undefined && demandSpec.type !== 'mnl') {
    throw new Error(`${where}: demand.type должен быть "mnl"`);
  }
  const mode = demandSpec.mode === 'poisson' ? 'poisson' : 'exact';
  const startRaw = obj.start_price;
  const startPrice =
    startRaw === 'min' || startRaw === 'max' || typeof startRaw === 'number' ? startRaw : 'max';

  let nPeriods = Number(obj.periods ?? 0);
  const times = Array.isArray(obj.times) ? (obj.times as number[]) : null;
  if (!nPeriods && times && times.length > 1) nPeriods = times.length - 1;
  if (!nPeriods && Array.isArray(demandSpec.arrivals)) nPeriods = demandSpec.arrivals.length;
  if (!nPeriods) throw new Error(`${where}: не удалось понять число периодов (periods)`);

  const toArray = (v: unknown, name: string): number[] => {
    if (Array.isArray(v)) {
      if (v.length !== nPeriods) {
        throw new Error(`${where}: ${name} — одно число или список длины ${nPeriods}`);
      }
      return v.map(Number);
    }
    if (typeof v === 'number') return Array(nPeriods).fill(v);
    throw new Error(`${where}: не задан ${name}`);
  };

  let arrivalsArr: number[];
  if (demandSpec.arrivals !== undefined) {
    arrivalsArr = toArray(demandSpec.arrivals, 'demand.arrivals');
  } else if (typeof demandSpec.arrival_rate === 'number' && times && times.length === nPeriods + 1) {
    arrivalsArr = Array.from(
      { length: nPeriods },
      (_, k) => Number(demandSpec.arrival_rate) * (times[k + 1] - times[k])
    );
  } else {
    throw new Error(`${where}: нужен demand.arrivals (или arrival_rate + times)`);
  }

  const alphaSpec = (demandSpec.alpha ?? {}) as { A?: unknown; B?: unknown };
  const alphaAArr = toArray(alphaSpec.A, 'demand.alpha.A');
  const alphaBArr = toArray(alphaSpec.B, 'demand.alpha.B');
  const betaArr = toArray(demandSpec.beta, 'demand.beta');

  const periods: PeriodParam[] = Array.from({ length: nPeriods }, (_, k) => ({
    arrivals: arrivalsArr[k],
    alphaA: alphaAArr[k],
    alphaB: alphaBArr[k],
    beta: betaArr[k],
  }));

  return {
    id,
    source,
    name: typeof obj.name === 'string' && obj.name ? obj.name : (path ?? 'Импортированный сценарий'),
    priceMin,
    priceMax,
    nLevels,
    capacityA,
    capacityB,
    nPeriods,
    startPrice,
    mode,
    periods: periods.length ? periods : makeUniformPeriods(nPeriods, 8, 4.5, 4.2, 0.0005),
    expect: parseExpect(obj.expect, where),
    overrides: obj.overrides as ScenarioConfig['overrides'],
  };
}

/** Короткая подпись источника сценария */
export function describeSource(config: ScenarioConfig): string {
  const s = config.source;
  if (!s) return 'вручную';
  if (s.kind === 'file') return `scenarios/${s.path}`;
  if (s.kind === 'generated') return `сгенерирован, seed ${s.seed}`;
  return 'вручную';
}

/** JSON сценария «как в репозитории»: отступ 2, короткие списки чисел и пары — в одну строку */
export function stringifyScenario(config: ScenarioConfig): string {
  const text = JSON.stringify(scenarioToJson(config), null, 2);
  // сворачиваем массивы без вложенных объектов в одну строку
  return (
    text.replace(/\[\s*([^\[\]{}]*?)\s*\]/g, (_, inner: string) => `[${inner.split(/,\s*/).join(', ')}]`) +
    '\n'
  );
}
