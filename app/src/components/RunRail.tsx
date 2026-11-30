import { useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FileJson, Plus, Shuffle, Upload } from 'lucide-react';
import { copiesOf, STRATEGIES, strategyOf } from '../engine/baselines';
import {
  DemandMode,
  ScenarioConfig,
  PlayerKey,
  StrategyId,
  SyntheticGenOptions,
  TournamentOptions,
} from '../engine/types';

export interface GenerateRequest {
  count: number;
  seed: number;
  mode: DemandMode;
  genOptions: SyntheticGenOptions;
}

interface RunRailProps {
  suite: ScenarioConfig[];
  selectedIds: string[];
  onChangeSelected: (ids: string[]) => void;
  activeId: string | null;
  onOpenScenario: (id: string) => void;
  modifiedIds: Set<string>;
  fileErrors: string[];
  onGenerate: (req: GenerateRequest) => void;
  onImportFiles: (files: FileList) => void;
  onNewScenario: () => void;
  importError: string | null;

  /** участники: id стратегии, а при нескольких копиях — id#1, id#2… */
  selectedStrategies: PlayerKey[];
  onChangeStrategies: (next: PlayerKey[]) => void;
  options: TournamentOptions;
  onChangeOptions: (next: TournamentOptions) => void;
}

const DEFAULT_STRATEGIES: StrategyId[] = ['dp_nash', 'myopic_1step', 'target_pace', 'stackelberg_1ply'];

export function RunRail(props: RunRailProps) {
  const {
    suite,
    selectedIds,
    onChangeSelected,
    activeId,
    onOpenScenario,
    modifiedIds,
    fileErrors,
    selectedStrategies,
    onChangeStrategies,
    options,
    onChangeOptions,
  } = props;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [genOpen, setGenOpen] = useState(false);
  const [gen, setGen] = useState<GenerateRequest>({
    count: 5,
    seed: 1,
    mode: 'exact',
    genOptions: { randomizePriceLevels: false, randomizeAsymmetricSeats: false },
  });

  const toggleScenario = (id: string) =>
    onChangeSelected(
      selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]
    );
  const withoutStrategy = (id: StrategyId) => selectedStrategies.filter((p) => strategyOf(p) !== id);
  const toggleStrategy = (id: StrategyId) =>
    onChangeStrategies(copiesOf(selectedStrategies, id) > 0 ? withoutStrategy(id) : [...selectedStrategies, id]);
  const setCopies = (id: StrategyId, n: number) =>
    onChangeStrategies([...withoutStrategy(id), ...Array.from({ length: Math.max(0, n) }, () => id)]);

  const groups: Array<{ title: string; items: ScenarioConfig[] }> = [
    { title: 'Файлы app/scenarios', items: suite.filter((s) => s.source?.kind === 'file') },
    { title: 'Сгенерированные', items: suite.filter((s) => s.source?.kind === 'generated') },
    { title: 'Свои (в браузере)', items: suite.filter((s) => !s.source || s.source.kind === 'manual') },
  ];
  const hasPoisson = suite.some((s) => selectedIds.includes(s.id) && s.mode === 'poisson');

  return (
    <aside className="w-[320px] shrink-0 bg-rail border-r border-slate-400 flex flex-col overflow-y-auto">
      {/* Сценарии */}
      <section className="px-4 pt-4 pb-5">
        <div className="rail-head -mx-4 -mt-4 mb-3">
          <h2 className="label-caps !text-slate-900 !font-semibold">1 · Сценарии</h2>
          <span className="text-xs font-mono text-slate-500">
            {selectedIds.length} из {suite.length}
          </span>
        </div>
        <div className="flex gap-3 text-xs text-slate-500 mb-2">
          <button type="button" className="hover:text-slate-950 cursor-pointer" onClick={() => onChangeSelected(suite.map((s) => s.id))}>
            выбрать все
          </button>
          <button type="button" className="hover:text-slate-950 cursor-pointer" onClick={() => onChangeSelected([])}>
            снять
          </button>
        </div>

        {fileErrors.length > 0 && (
          <div className="mb-2 px-2.5 py-2 border border-rose-200 bg-rose-50 text-[11px] text-rose-800 space-y-1">
            {fileErrors.map((e) => (
              <div key={e}>{e}</div>
            ))}
          </div>
        )}

        <div className="space-y-3">
          {groups.map(
            (g) =>
              g.items.length > 0 && (
                <div key={g.title}>
                  <div className="text-[11px] font-medium text-slate-600 mb-1">{g.title}</div>
                  <ul className="bg-white border border-slate-300">
                    {g.items.map((sc) => {
                      const active = sc.id === activeId;
                      const checked = selectedIds.includes(sc.id);
                      const checksCount = (sc.expect?.leader ? 1 : 0) + (sc.expect?.beats?.length ?? 0);
                      return (
                        <li
                          key={sc.id}
                          className={`flex items-center gap-2 border-b border-slate-200 last:border-b-0 ${
                            active ? 'bg-slate-100' : 'hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleScenario(sc.id)}
                            aria-label={`Включить «${sc.name}» в прогон`}
                            className="ml-1 cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() => onOpenScenario(sc.id)}
                            className={`flex-1 min-w-0 text-left py-1.5 pr-1 cursor-pointer ${
                              active ? 'border-l-[3px] border-ink -ml-[3px] pl-[3px]' : ''
                            }`}
                            title={sc.name}
                          >
                            <span className="flex items-baseline gap-1.5">
                              <span className={`text-[13px] truncate ${active ? 'font-medium text-slate-950' : 'text-slate-800'}`}>
                                {sc.name}
                              </span>
                              {modifiedIds.has(sc.id) && <span className="text-air-b text-xs" title="Изменён">●</span>}
                            </span>
                            <span className="flex items-center gap-2 text-[11px] font-mono text-slate-500">
                              <span>{sc.source?.kind === 'file' ? sc.source.path : sc.source?.kind === 'generated' ? `seed ${sc.source.seed}` : 'вручную'}</span>
                              <span>·</span>
                              <span>{sc.mode === 'exact' ? 'точн.' : 'пуасс.'}</span>
                              {checksCount > 0 && (
                                <>
                                  <span>·</span>
                                  <span title="Проверок в сценарии">{checksCount} пров.</span>
                                </>
                              )}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )
          )}
        </div>

        <div className="flex flex-wrap gap-1.5 mt-3">
          <button type="button" className="btn" onClick={() => setGenOpen((v) => !v)} aria-expanded={genOpen}>
            <Shuffle className="w-3.5 h-3.5" />
            Сгенерировать
            {genOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) props.onImportFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button type="button" className="btn" onClick={() => fileInputRef.current?.click()}>
            <Upload className="w-3.5 h-3.5" />
            JSON
          </button>
          <button type="button" className="btn" onClick={props.onNewScenario} title="Копия открытого сценария">
            <Plus className="w-3.5 h-3.5" />
            Новый
          </button>
        </div>
        {props.importError && <p className="mt-2 text-[11px] text-rose-700">{props.importError}</p>}

        {genOpen && (
          <div className="mt-3 p-3 bg-white border border-slate-300 space-y-2.5 text-xs">
            <p className="text-[11px] text-slate-500 leading-snug">
              Один seed — всегда одни и те же данные, так что прогон можно повторить.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="block text-[11px] text-slate-500 mb-0.5">Сколько</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={gen.count}
                  onChange={(e) => setGen({ ...gen, count: Math.max(1, Math.min(30, Math.round(Number(e.target.value) || 1))) })}
                  className="field"
                />
              </label>
              <label>
                <span className="block text-[11px] text-slate-500 mb-0.5">Начальный seed</span>
                <input
                  type="number"
                  min={1}
                  value={gen.seed}
                  onChange={(e) => setGen({ ...gen, seed: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
                  className="field"
                />
              </label>
            </div>
            <div className="seg w-full" role="group" aria-label="Спрос">
              <button type="button" className="flex-1" aria-pressed={gen.mode === 'exact'} onClick={() => setGen({ ...gen, mode: 'exact' })}>
                Точный
              </button>
              <button type="button" className="flex-1" aria-pressed={gen.mode === 'poisson'} onClick={() => setGen({ ...gen, mode: 'poisson' })}>
                Пуассон
              </button>
            </div>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={gen.genOptions.randomizePriceLevels}
                onChange={(e) => setGen({ ...gen, genOptions: { ...gen.genOptions, randomizePriceLevels: e.target.checked } })}
              />
              <span>Случайное число уровней цен (иначе 24)</span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={gen.genOptions.randomizeAsymmetricSeats}
                onChange={(e) => setGen({ ...gen, genOptions: { ...gen.genOptions, randomizeAsymmetricSeats: e.target.checked } })}
              />
              <span>Разное число мест у A и B</span>
            </label>
            <button
              type="button"
              className="btn btn-primary w-full justify-center"
              onClick={() => {
                props.onGenerate(gen);
                setGen({ ...gen, seed: gen.seed + gen.count });
              }}
            >
              Добавить seed {gen.seed}
              {gen.count > 1 ? `–${gen.seed + gen.count - 1}` : ''}
            </button>
          </div>
        )}
      </section>

      {/* Стратегии */}
      <section className="px-4 pt-4 pb-5">
        <div className="rail-head -mx-4 -mt-4 mb-3">
          <h2 className="label-caps !text-slate-900 !font-semibold">2 · Стратегии</h2>
          <span className={`text-xs font-mono ${selectedStrategies.length < 2 ? 'text-rose-700' : 'text-slate-500'}`}>
            {selectedStrategies.length < 2 ? 'нужно ≥ 2' : `участников: ${selectedStrategies.length}`}
          </span>
        </div>
        <div className="flex gap-3 text-xs text-slate-500 mb-2">
          <button type="button" className="hover:text-slate-950 cursor-pointer" onClick={() => onChangeStrategies(STRATEGIES.map((s) => s.id))}>
            все
          </button>
          <button type="button" className="hover:text-slate-950 cursor-pointer" onClick={() => onChangeStrategies(DEFAULT_STRATEGIES)}>
            базовые 4
          </button>
          <button type="button" className="hover:text-slate-950 cursor-pointer" onClick={() => onChangeStrategies([])}>
            снять
          </button>
        </div>
        <p className="text-[11px] text-slate-500 leading-snug mb-2">
          «+» справа выставляет стратегию ещё раз: копии играют друг с другом и с остальными как
          отдельные участники (DP #1, DP #2).
        </p>
        <ul className="bg-white border border-slate-300">
          {STRATEGIES.map((st) => {
            const copies = copiesOf(selectedStrategies, st.id);
            const checked = copies > 0;
            return (
              <li key={st.id} className="border-b border-slate-200 last:border-b-0">
                <div className="flex items-start gap-2 py-1.5 pr-2.5 hover:bg-slate-50">
                <label className="flex items-start gap-2 flex-1 min-w-0 cursor-pointer" title={st.description}>
                  <input type="checkbox" className="mt-1 ml-1" checked={checked} onChange={() => toggleStrategy(st.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`text-[13px] ${checked ? 'text-slate-950 font-medium' : 'text-slate-700'}`}>{st.name}</span>
                      {!checked && <span className="text-[10px] font-mono text-slate-400">{st.id}</span>}
                    </span>
                    <span className="block text-[11px] text-slate-500 leading-snug">{st.description}</span>
                  </span>
                </label>
                {checked && (
                  <span
                    className="flex items-center border border-slate-300 bg-white text-xs font-mono shrink-0 mt-0.5"
                    title="Сколько раз выставить эту стратегию: копии играют друг с другом и с остальными как отдельные участники"
                  >
                    <button
                      type="button"
                      className="px-1.5 hover:bg-slate-100 cursor-pointer"
                      onClick={() => setCopies(st.id, copies - 1)}
                      aria-label={`Убрать одну копию ${st.name}`}
                    >
                      −
                    </button>
                    <span className="px-1 min-w-[22px] text-center">×{copies}</span>
                    <button
                      type="button"
                      className="px-1.5 hover:bg-slate-100 cursor-pointer"
                      onClick={() => setCopies(st.id, copies + 1)}
                      aria-label={`Добавить ещё одну копию ${st.name}`}
                    >
                      +
                    </button>
                  </span>
                )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Параметры прогона */}
      <section className="px-4 pt-4 pb-6">
        <div className="rail-head -mx-4 -mt-4 mb-3">
          <h2 className="label-caps !text-slate-900 !font-semibold">3 · Параметры прогона</h2>
        </div>
        <div className="space-y-3 text-xs">
          <div>
            <div className="text-[11px] text-slate-500 mb-1">Пары</div>
            <div className="seg w-full" role="group" aria-label="Формат турнира">
              <button
                type="button"
                className="flex-1"
                aria-pressed={options.format === 'unique_pairs'}
                onClick={() => onChangeOptions({ ...options, format: 'unique_pairs' })}
                title="Каждая пара играет один раз: первая стратегия за A, вторая за B"
              >
                Один раз
              </button>
              <button
                type="button"
                className="flex-1"
                aria-pressed={options.format === 'full_round_robin'}
                onClick={() => onChangeOptions({ ...options, format: 'full_round_robin' })}
                title="Каждая пара играет дважды, со сменой ролей A и B"
              >
                Со сменой сторон
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label>
              <span className="block text-[11px] text-slate-500 mb-0.5">Партий МК</span>
              <input
                type="number"
                min={1}
                max={5000}
                step={50}
                value={options.mcSims}
                disabled={!hasPoisson}
                title={hasPoisson ? 'Сколько случайных партий усредняется в каждом матче' : 'Нужно только для сценариев с пуассоновским спросом'}
                onChange={(e) => onChangeOptions({ ...options, mcSims: Math.max(1, Math.min(5000, Math.round(Number(e.target.value) || 1))) })}
                className="field"
              />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-0.5">Seed партий</span>
              <input
                type="number"
                min={1}
                value={options.seed}
                onChange={(e) => onChangeOptions({ ...options, seed: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
                className="field"
              />
            </label>
          </div>
          <p className="text-[11px] text-slate-500 leading-snug flex gap-1.5">
            <FileJson className="w-3.5 h-3.5 shrink-0 mt-px" />
            Тот же набор без браузера: <span className="font-mono">npm run suite</span>
          </p>
        </div>
      </section>
    </aside>
  );
}
