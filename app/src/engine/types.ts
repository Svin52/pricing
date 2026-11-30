export type DemandMode = 'exact' | 'poisson';

export type TournamentFormat = 'unique_pairs' | 'full_round_robin';

export type StartPriceSpec = 'max' | 'min' | number;

export type StrategyId =
  | 'dp_nash'
  | 'myopic_1step'
  | 'myopic_2step'
  | 'target_pace'
  | 's_curve'
  | 'undercut'
  | 'tit_for_tat'
  | 'shadow_price'
  | 'stackelberg_1ply';

/**
 * Участник турнира. Обычно совпадает с id стратегии ("dp_nash"), но одну стратегию можно
 * выставить несколько раз — тогда участники "dp_nash#1", "dp_nash#2" и т. д.
 */
export type PlayerKey = string;

export interface SyntheticGenOptions {
  randomizePriceLevels: boolean;
  randomizeAsymmetricSeats: boolean;
}

export interface StrategyMeta {
  id: StrategyId;
  name: string;
  shortName: string;
  category: 'Равновесие' | 'Жадный поиск' | 'Темп и фазы' | 'Реактивные' | 'Игровые';
  description: string;
}

export interface PeriodParam {
  arrivals: number;
  alphaA: number;
  alphaB: number;
  beta: number;
}

/**
 * Manual cell overrides for demand tables: key = `${k}:${ia}:${ib}` -> value
 */
export interface DemandOverrides {
  demandA: Record<string, number>;
  demandB: Record<string, number>;
}

/**
 * Ожидания сценария — то, что делает сценарий «тестом».
 * Задаются в JSON-файле сценария в ключе "expect" (Python-пакет этот ключ игнорирует).
 */
export interface Expectations {
  /** Эта стратегия должна занять 1-е место по средней выручке в этом сценарии */
  leader?: StrategyId;
  /** Пары [X, Y]: в очных матчах этого сценария X в среднем зарабатывает больше Y */
  beats?: Array<[StrategyId, StrategyId]>;
}

/** Откуда взялся сценарий в наборе */
export type ScenarioSource =
  | { kind: 'file'; path: string }
  | { kind: 'generated'; seed: number }
  | { kind: 'manual' };

export interface ScenarioConfig {
  id: string;
  name: string;
  source?: ScenarioSource;
  expect?: Expectations;
  priceMin: number;
  priceMax: number;
  nLevels: number;
  capacityA: number;
  capacityB: number;
  nPeriods: number;
  startPrice: StartPriceSpec;
  mode: DemandMode;
  periods: PeriodParam[];
  overrides?: DemandOverrides;
}

/**
 * Precomputed scenario arrays mirroring Python's `pricing.scenario.Scenario`.
 * Flat TypedArrays for fast DP solving and simulation:
 *   demandA[k * K * K + ia * K + ib]
 *   monoA[k * K + ia]
 */
export interface ScenarioData {
  name: string;
  prices: Float64Array;
  nLevels: number;
  nPeriods: number;
  capacityA: number;
  capacityB: number;
  startPriceIndex: number;
  mode: DemandMode;
  demandA: Float64Array;
  demandB: Float64Array;
  monoA: Float64Array;
  monoB: Float64Array;
}

export interface StrategyState {
  period: number;
  player: 'A' | 'B';
  mySeats: number;
  oppSeats: number;
  myLevel: number;
  oppLevel: number; // -1 if opponent is sold out
  myRevenue: number;
  oppRevenue: number;
}

export interface DPSolution {
  nPeriods: number;
  capacityA: number;
  capacityB: number;
  nLevels: number;
  policy: Int16Array; // shape (N+1, cA+1, cB+1, K)
  expectedRevA: number;
  expectedRevB: number;
  seconds: number;
  scenarioHash: string;
}

export interface StepRecord {
  period: number;
  mover: '-' | 'A' | 'B';
  levelA: number;
  levelB: number;
  prevLevelA: number;
  prevLevelB: number;
  priceA: number;
  priceB: number;
  seatsA: number;
  seatsB: number;
  demandA: number;
  demandB: number;
  soldA: number;
  soldB: number;
  revenueA: number;
  revenueB: number;
  cumRevenueA: number;
  cumRevenueB: number;
}

export interface MonteCarloSummary {
  nSims: number;
  meanA: number;
  meanB: number;
  seA: number;
  seB: number;
  avgLeftA: number;
  avgLeftB: number;
  winRateA: number;
  winRateB: number;
  drawRate: number;
}

export interface MatchResult {
  id: string;
  /** участники (PlayerKey), а не id стратегий */
  strategyA: PlayerKey;
  strategyB: PlayerKey;
  round?: number;
  totalRounds?: number;
  /** Primary metric used in standings (exact revenue, MC mean, or single realization in multi-match series) */
  revenueA: number;
  revenueB: number;
  /** Sample trajectory revenue (equals revenueA/B in exact mode) */
  sampleRevenueA: number;
  sampleRevenueB: number;
  soldA: number;
  soldB: number;
  leftA: number;
  leftB: number;
  avgPriceA: number;
  avgPriceB: number;
  winner: 'A' | 'B' | 'draw';
  seed: number;
  steps: StepRecord[];
  mc?: MonteCarloSummary;
}

export interface StandingRow {
  rank: number;
  /** участник (PlayerKey) */
  strategyId: PlayerKey;
  name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  totalRevenue: number;
  avgRevenue: number;
  avgLeftover: number;
  avgLoadFactor: number;
  avgSoldPrice: number;
}

export interface TournamentOptions {
  format: TournamentFormat;
  /** Партий Монте-Карло на матч (только для пуассоновского спроса) */
  mcSims: number;
  seed: number;
}

export interface RunLogEntry {
  /** секунды от начала прогона */
  t: number;
  level: 'info' | 'ok' | 'fail' | 'warn';
  text: string;
}

export interface CheckResult {
  scenarioIndex: number;
  scenarioName: string;
  label: string;
  status: 'pass' | 'fail' | 'skip';
  detail: string;
}

export interface ScenarioRunInfo {
  dpSeconds: number | null;
  dpCached: boolean;
  dpExpectedA: number | null;
  dpExpectedB: number | null;
}

export interface TournamentResult {
  id: string;
  createdAt: string;
  scenarioConfig: ScenarioConfig;
  /** Сценарии прогона; match.round = индекс сценария + 1 */
  roundScenarios: ScenarioConfig[];
  scenarioInfo: ScenarioRunInfo[];
  /** участники прогона (PlayerKey) */
  strategies: PlayerKey[];
  options: TournamentOptions;
  dpSeconds: number | null;
  dpExpectedA: number | null;
  dpExpectedB: number | null;
  totalSeconds: number;
  standings: StandingRow[];
  matches: MatchResult[];
  checks: CheckResult[];
  log: RunLogEntry[];
  /** Откуда прогон: из браузера или из `npm run suite` */
  origin?: 'app' | 'cli';
}
