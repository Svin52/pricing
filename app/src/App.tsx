import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MatchInspectorView } from './components/MatchInspectorView';
import { ResultsView } from './components/ResultsView';
import { GenerateRequest, RunRail } from './components/RunRail';
import { FileRun, RunsView } from './components/RunsView';
import { ScenarioView } from './components/ScenarioView';
import { TopBar, WorkspaceTab } from './components/TopBar';
import { STRATEGY_MAP } from './engine/baselines';
import { generateSyntheticScenario, hashScenarioConfig } from './engine/demand';
import { parseScenarioJson } from './engine/scenarioFile';
import { SuiteProgress } from './engine/suite';
import {
  MatchResult,
  RunLogEntry,
  ScenarioConfig,
  StrategyId,
  TournamentOptions,
  TournamentResult,
} from './engine/types';
import type { WorkerRequest, WorkerResponse } from './engine/worker';

/* ------------------------------------------------------------------ файлы */

// Сценарии из app/scenarios/*.json попадают в приложение при сборке/запуске dev-сервера.
const scenarioFiles = import.meta.glob('../scenarios/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

// Прогоны из `npm run suite` (app/runs/*.json) — грузятся по клику.
const runFiles = import.meta.glob('../runs/*.json', { query: '?raw', import: 'default' }) as Record<
  string,
  () => Promise<string>
>;

function loadFileScenarios(): { scenarios: ScenarioConfig[]; errors: string[] } {
  const scenarios: ScenarioConfig[] = [];
  const errors: string[] = [];
  for (const [path, raw] of Object.entries(scenarioFiles).sort(([a], [b]) => a.localeCompare(b))) {
    const name = path.split('/').pop()!;
    try {
      scenarios.push(parseScenarioJson(JSON.parse(raw), name));
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `${name}: ${String(err)}`);
    }
  }
  return { scenarios, errors };
}

const FILE_RUNS: FileRun[] = Object.entries(runFiles)
  .map(([path, load]) => ({
    name: path.split('/').pop()!,
    load: async () => validateRun(JSON.parse(await load())),
  }))
  .sort((a, b) => b.name.localeCompare(a.name));

function validateRun(raw: unknown): TournamentResult {
  const r = raw as TournamentResult;
  if (!r || !Array.isArray(r.matches) || !Array.isArray(r.standings) || !Array.isArray(r.roundScenarios)) {
    throw new Error('Это не файл прогона AeroNash (нет matches / standings / roundScenarios)');
  }
  return { ...r, checks: r.checks ?? [], log: r.log ?? [], scenarioInfo: r.scenarioInfo ?? [] };
}

/* --------------------------------------------------------- localStorage */

const LS_LOCAL_SCENARIOS = 'aeronash_local_scenarios_v1';
const LS_SETTINGS = 'aeronash_settings_v1';
const LS_RUNS = 'aeronash_runs_v1';
const MAX_HISTORY = 15;

function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLS(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** История прогонов: если не влезает в хранилище, выкидываем самые старые */
function persistHistory(runs: TournamentResult[]): TournamentResult[] {
  let list = runs.slice(0, MAX_HISTORY);
  while (list.length > 0 && !writeLS(LS_RUNS, list)) list = list.slice(0, -1);
  return list;
}

interface Settings {
  selectedIds: string[] | null;
  strategies: StrategyId[];
  options: TournamentOptions;
}

const DEFAULT_SETTINGS: Settings = {
  selectedIds: null,
  strategies: ['dp_nash', 'myopic_1step', 'target_pace', 'stackelberg_1ply'],
  options: { format: 'unique_pairs', mcSims: 200, seed: 42 },
};

const FILES = loadFileScenarios();

/* -------------------------------------------------------------------- App */

export default function App() {
  const initialSettings = useMemo(() => {
    const s = readLS<Settings>(LS_SETTINGS, DEFAULT_SETTINGS);
    return {
      ...DEFAULT_SETTINGS,
      ...s,
      strategies: (s.strategies ?? DEFAULT_SETTINGS.strategies).filter((id) => id in STRATEGY_MAP),
      options: { ...DEFAULT_SETTINGS.options, ...s.options },
    };
  }, []);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('results');
  const mainRef = useRef<HTMLElement | null>(null);

  // --- набор сценариев
  const [localItems, setLocalItems] = useState<ScenarioConfig[]>(() =>
    readLS<ScenarioConfig[]>(LS_LOCAL_SCENARIOS, [])
  );
  const [fileEdits, setFileEdits] = useState<Record<string, ScenarioConfig>>({});
  const suite = useMemo(
    () => [...FILES.scenarios.map((f) => fileEdits[f.id] ?? f), ...localItems],
    [fileEdits, localItems]
  );
  const modifiedIds = useMemo(() => {
    const set = new Set<string>();
    for (const f of FILES.scenarios) {
      const e = fileEdits[f.id];
      if (e && JSON.stringify(e) !== JSON.stringify(f)) set.add(f.id);
    }
    return set;
  }, [fileEdits]);

  const [selectedIds, setSelectedIds] = useState<string[]>(
    () => initialSettings.selectedIds ?? FILES.scenarios.map((s) => s.id)
  );
  const [activeId, setActiveId] = useState<string | null>(() => suite[0]?.id ?? null);
  const [strategies, setStrategies] = useState<StrategyId[]>(initialSettings.strategies);
  const [options, setOptions] = useState<TournamentOptions>(initialSettings.options);
  const [importError, setImportError] = useState<string | null>(null);

  const existingSelected = useMemo(
    () => selectedIds.filter((id) => suite.some((s) => s.id === id)),
    [selectedIds, suite]
  );
  const runScenarios = useMemo(
    () => suite.filter((s) => existingSelected.includes(s.id)),
    [suite, existingSelected]
  );
  const activeScenario = suite.find((s) => s.id === activeId) ?? suite[0] ?? null;

  useEffect(() => {
    writeLS(LS_LOCAL_SCENARIOS, localItems);
  }, [localItems]);
  useEffect(() => {
    writeLS(LS_SETTINGS, { selectedIds, strategies, options });
  }, [selectedIds, strategies, options]);

  // --- результаты
  const [result, setResult] = useState<TournamentResult | null>(null);
  const [history, setHistory] = useState<TournamentResult[]>(() =>
    readLS<TournamentResult[]>(LS_RUNS, []).map(validateRunSafe).filter(Boolean) as TournamentResult[]
  );
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [lastRunSignature, setLastRunSignature] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isRerolling, setIsRerolling] = useState(false);
  const [progress, setProgress] = useState<SuiteProgress | null>(null);
  const [liveLog, setLiveLog] = useState<RunLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [runsImportError, setRunsImportError] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const rerollTargetIdRef = useRef<string | null>(null);

  const currentSignature = useMemo(
    () =>
      JSON.stringify({
        scenarios: runScenarios.map((s) => hashScenarioConfig(s) + JSON.stringify(s.expect ?? null)),
        strategies,
        options,
      }),
    [runScenarios, strategies, options]
  );
  const isDirty = Boolean(result && lastRunSignature && lastRunSignature !== currentSignature);
  const canRun = strategies.length >= 2 && runScenarios.length > 0;

  // --- воркер
  useEffect(() => {
    const worker = new Worker(new URL('./engine/worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.requestId !== reqIdRef.current) return;

      if (msg.type === 'progress') {
        setProgress(msg);
      } else if (msg.type === 'log') {
        setLiveLog((prev) => [...prev, msg.entry]);
      } else if (msg.type === 'suite_done') {
        setResult(msg.result);
        setSelectedMatchId(msg.result.matches[0]?.id ?? null);
        setHistory((prev) => persistHistory([msg.result, ...prev]));
        setIsRunning(false);
        setProgress(null);
      } else if (msg.type === 'reroll_done') {
        const targetId = rerollTargetIdRef.current;
        setResult((prev) => (prev && targetId ? applyReroll(prev, targetId, msg.steps, msg.seed) : prev));
        setIsRerolling(false);
      } else if (msg.type === 'error') {
        setError(msg.message);
        setIsRunning(false);
        setIsRerolling(false);
        setProgress(null);
      }
    };
    worker.onerror = (ev) => {
      setError(ev.message || 'Ошибка в фоновом потоке');
      setIsRunning(false);
      setIsRerolling(false);
    };
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const startRun = useCallback(
    (scenarios: ScenarioConfig[], strats: StrategyId[], opts: TournamentOptions, signature: string) => {
      if (!workerRef.current || strats.length < 2 || scenarios.length === 0) return;
      const requestId = ++reqIdRef.current;
      setIsRunning(true);
      setError(null);
      setLiveLog([]);
      setProgress(null);
      setLastRunSignature(signature);
      const req: WorkerRequest = { type: 'run_suite', requestId, scenarios, strategies: strats, options: opts };
      workerRef.current.postMessage(req);
    },
    []
  );

  // первый прогон сразу при открытии, чтобы было что смотреть
  const didInitialRun = useRef(false);
  useEffect(() => {
    if (didInitialRun.current) return;
    didInitialRun.current = true;
    if (canRun) startRun(runScenarios, strategies, options, currentSignature);
  }, [canRun, runScenarios, strategies, options, currentSignature, startRun]);

  const handleRun = () => {
    if (!canRun) return;
    if (activeTab !== 'results') setActiveTab('results');
    startRun(runScenarios, strategies, options, currentSignature);
  };

  // при смене вкладки или сценария — наверх
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [activeTab, activeId, selectedMatchId]);

  // --- действия со сценариями
  const updateScenario = (next: ScenarioConfig) => {
    if (next.source?.kind === 'file') {
      setFileEdits((prev) => ({ ...prev, [next.id]: next }));
    } else {
      setLocalItems((prev) => prev.map((s) => (s.id === next.id ? next : s)));
    }
  };

  const addLocal = (items: ScenarioConfig[], select = true) => {
    const fresh = items.filter((it) => !suite.some((s) => s.id === it.id));
    if (fresh.length) setLocalItems((prev) => [...prev, ...fresh]);
    if (select) setSelectedIds((prev) => Array.from(new Set([...prev, ...items.map((i) => i.id)])));
    if (items[0]) setActiveId(items[0].id);
  };

  const handleGenerate = (req: GenerateRequest) => {
    const flags = `${req.genOptions.randomizePriceLevels ? 'K' : ''}${req.genOptions.randomizeAsymmetricSeats ? 'S' : ''}`;
    const items = Array.from({ length: req.count }, (_, i) => {
      const sc = generateSyntheticScenario(req.mode, req.genOptions, req.seed + i);
      return { ...sc, id: `${sc.id}${flags ? `-${flags}` : ''}` };
    });
    addLocal(items);
    setActiveTab('scenario');
  };

  const handleImportFiles = async (files: FileList) => {
    setImportError(null);
    const items: ScenarioConfig[] = [];
    for (const [i, f] of Array.from(files).entries()) {
      try {
        const sc = parseScenarioJson(JSON.parse(await f.text()), f.name);
        items.push({ ...sc, id: `import-${Date.now()}-${i}`, source: { kind: 'manual' } });
      } catch (err) {
        setImportError(err instanceof Error ? err.message : `${f.name}: не удалось прочитать`);
      }
    }
    if (items.length) {
      addLocal(items);
      setActiveTab('scenario');
    }
  };

  const duplicateScenario = (base: ScenarioConfig | null) => {
    if (!base) return;
    const copy: ScenarioConfig = {
      ...structuredClone(base),
      id: `manual-${Date.now()}`,
      name: `Копия: ${base.name}`,
      source: { kind: 'manual' },
    };
    addLocal([copy]);
    setActiveTab('scenario');
  };

  const removeScenario = (id: string) => {
    const idx = suite.findIndex((s) => s.id === id);
    setLocalItems((prev) => prev.filter((s) => s.id !== id));
    setSelectedIds((prev) => prev.filter((x) => x !== id));
    const next = suite.filter((s) => s.id !== id);
    setActiveId(next[Math.max(0, idx - 1)]?.id ?? null);
  };

  /** Открыть данные сценария из прогона (если его нет в наборе — добавить копию) */
  const openRunScenario = (scenarioIndex: number) => {
    const sc = result?.roundScenarios[scenarioIndex];
    if (!sc) return;
    if (suite.some((s) => s.id === sc.id)) {
      setActiveId(sc.id);
    } else {
      addLocal([{ ...structuredClone(sc), id: `from-run-${Date.now()}`, source: { kind: 'manual' } }], false);
    }
    setActiveTab('scenario');
  };

  // --- прогоны
  const openRun = (run: TournamentResult) => {
    setResult(run);
    setSelectedMatchId(run.matches[0]?.id ?? null);
    setLastRunSignature(null);
    setError(null);
    setActiveTab('results');
  };

  const repeatRun = (run: TournamentResult) => {
    setStrategies(run.strategies.filter((id) => id in STRATEGY_MAP));
    setOptions({ ...DEFAULT_SETTINGS.options, ...run.options });
    const ids: string[] = [];
    const toAdd: ScenarioConfig[] = [];
    run.roundScenarios.forEach((sc, i) => {
      const same = suite.find((s) => s.id === sc.id && hashScenarioConfig(s) === hashScenarioConfig(sc));
      if (same) ids.push(same.id);
      else {
        const copy = { ...structuredClone(sc), id: `from-run-${Date.now()}-${i}`, source: { kind: 'manual' as const } };
        toAdd.push(copy);
        ids.push(copy.id);
      }
    });
    if (toAdd.length) setLocalItems((prev) => [...prev, ...toAdd]);
    setSelectedIds(ids);
    setResult(run);
    setActiveTab('results');
  };

  const handleReroll = (match: MatchResult) => {
    if (!workerRef.current || !result) return;
    const requestId = ++reqIdRef.current;
    rerollTargetIdRef.current = match.id;
    setIsRerolling(true);
    const req: WorkerRequest = {
      type: 'reroll_match',
      requestId,
      config: result.roundScenarios[(match.round ?? 1) - 1],
      strategyA: match.strategyA,
      strategyB: match.strategyB,
      seed: Math.floor(1 + Math.random() * 999999),
    };
    workerRef.current.postMessage(req);
  };

  const checksBadge = result
    ? {
        failed: result.checks.filter((c) => c.status === 'fail').length,
        passed: result.checks.filter((c) => c.status === 'pass').length,
      }
    : null;
  const pairsPerScenario =
    options.format === 'unique_pairs'
      ? (strategies.length * (strategies.length - 1)) / 2
      : strategies.length * (strategies.length - 1);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-paper text-slate-950">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onRun={handleRun}
        isRunning={isRunning}
        canRun={canRun}
        runSummary={`${runScenarios.length} сцен. × ${pairsPerScenario} пар = ${runScenarios.length * pairsPerScenario} матчей`}
        checksBadge={checksBadge}
        runsCount={history.length + FILE_RUNS.length}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <RunRail
          suite={suite}
          selectedIds={existingSelected}
          onChangeSelected={setSelectedIds}
          activeId={activeScenario?.id ?? null}
          onOpenScenario={(id) => {
            setActiveId(id);
            setActiveTab('scenario');
          }}
          modifiedIds={modifiedIds}
          fileErrors={FILES.errors}
          onGenerate={handleGenerate}
          onImportFiles={handleImportFiles}
          onNewScenario={() => duplicateScenario(activeScenario)}
          importError={importError}
          selectedStrategies={strategies}
          onChangeStrategies={setStrategies}
          options={options}
          onChangeOptions={setOptions}
        />

        <main ref={mainRef} className="flex-1 overflow-y-auto">
          {activeTab === 'scenario' &&
            (activeScenario ? (
              <ScenarioView
                key={activeScenario.id}
                config={activeScenario}
                onChangeConfig={updateScenario}
                isModified={modifiedIds.has(activeScenario.id)}
                onRevert={
                  activeScenario.source?.kind === 'file'
                    ? () =>
                        setFileEdits((prev) => {
                          const next = { ...prev };
                          delete next[activeScenario.id];
                          return next;
                        })
                    : undefined
                }
                onDuplicate={() => duplicateScenario(activeScenario)}
                onRemove={activeScenario.source?.kind === 'file' ? undefined : () => removeScenario(activeScenario.id)}
              />
            ) : (
              <div className="px-8 py-7 text-sm text-slate-500">
                Сценариев нет. Добавьте JSON в app/scenarios или сгенерируйте слева.
              </div>
            ))}

          {activeTab === 'results' && (
            <ResultsView
              result={result}
              isRunning={isRunning}
              progress={progress}
              liveLog={liveLog}
              error={error}
              isDirty={isDirty}
              canRun={canRun}
              onRun={handleRun}
              onInspectMatch={(id) => {
                setSelectedMatchId(id);
                setActiveTab('match');
              }}
              onOpenScenario={openRunScenario}
            />
          )}

          {activeTab === 'match' && (
            <MatchInspectorView
              tournament={result}
              selectedMatchId={selectedMatchId}
              onSelectMatch={setSelectedMatchId}
              onBackToTournament={() => setActiveTab('results')}
              onRerollPoissonSample={handleReroll}
              isRerolling={isRerolling}
            />
          )}

          {activeTab === 'runs' && (
            <RunsView
              history={history}
              fileRuns={FILE_RUNS}
              currentId={result?.id ?? null}
              onOpen={openRun}
              onOpenFile={async (f) => {
                setRunsImportError(null);
                try {
                  openRun(await f.load());
                } catch (err) {
                  setRunsImportError(`${f.name}: ${err instanceof Error ? err.message : String(err)}`);
                }
              }}
              onRepeat={repeatRun}
              onDelete={(id) => setHistory((prev) => persistHistory(prev.filter((r) => r.id !== id)))}
              onImport={async (file) => {
                setRunsImportError(null);
                try {
                  openRun(validateRun(JSON.parse(await file.text())));
                } catch (err) {
                  setRunsImportError(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
                }
              }}
              importError={runsImportError}
            />
          )}
        </main>
      </div>
    </div>
  );
}

function validateRunSafe(raw: unknown): TournamentResult | null {
  try {
    return validateRun(raw);
  } catch {
    return null;
  }
}

function applyReroll(
  prev: TournamentResult,
  targetId: string,
  steps: MatchResult['steps'],
  seed: number
): TournamentResult {
  const matches = prev.matches.map((m) => {
    if (m.id !== targetId) return m;
    const sc = prev.roundScenarios[(m.round ?? 1) - 1];
    const last = steps[steps.length - 1];
    const sampleRevenueA = last ? last.cumRevenueA : 0;
    const sampleRevenueB = last ? last.cumRevenueB : 0;
    const soldA = steps.reduce((acc, s) => acc + s.soldA, 0);
    const soldB = steps.reduce((acc, s) => acc + s.soldB, 0);
    return {
      ...m,
      seed,
      steps,
      sampleRevenueA,
      sampleRevenueB,
      soldA,
      soldB,
      leftA: sc.capacityA - soldA,
      leftB: sc.capacityB - soldB,
      avgPriceA: soldA > 0 ? sampleRevenueA / soldA : 0,
      avgPriceB: soldB > 0 ? sampleRevenueB / soldB : 0,
    };
  });
  return { ...prev, matches };
}
