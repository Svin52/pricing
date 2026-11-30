import { useMemo, useState } from 'react';
import { Copy, Download, RotateCcw, Trash2 } from 'lucide-react';
import { STRATEGIES, STRATEGY_MAP } from '../engine/baselines';
import { buildScenarioData, makeLinearPeriods, makeUniformPeriods } from '../engine/demand';
import { describeSource, stringifyScenario } from '../engine/scenarioFile';
import { Expectations, PeriodParam, ScenarioConfig, StrategyId } from '../engine/types';
import { downloadText, slugify } from '../utils/export';

interface ScenarioViewProps {
  config: ScenarioConfig;
  onChangeConfig: (next: ScenarioConfig) => void;
  /** сценарий из файла отличается от того, что лежит на диске */
  isModified: boolean;
  onRevert?: () => void;
  onDuplicate: () => void;
  onRemove?: () => void;
}

export function ScenarioView({
  config,
  onChangeConfig,
  isModified,
  onRevert,
  onDuplicate,
  onRemove,
}: ScenarioViewProps) {
  const [inspectPeriod, setInspectPeriod] = useState(0);
  const [matrixAirline, setMatrixAirline] = useState<'A' | 'B'>('A');
  const [editingCell, setEditingCell] = useState<{ ia: number; ib: number; value: string } | null>(
    null
  );

  const safePeriod = Math.min(inspectPeriod, Math.max(0, config.nPeriods - 1));
  const scenarioData = useMemo(() => buildScenarioData(config), [config]);

  const overrideCount =
    Object.keys(config.overrides?.demandA ?? {}).length +
    Object.keys(config.overrides?.demandB ?? {}).length;

  const updatePeriodCell = (idx: number, field: keyof PeriodParam, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    const nextPeriods = config.periods.map((p, i) =>
      i === idx ? { ...p, [field]: Math.max(0, val) } : p
    );
    onChangeConfig({ ...config, periods: nextPeriods });
  };

  const applyProfileShape = (kind: 'uniform' | 'ramp' | 'peak' | 'noise') => {
    const N = config.nPeriods;
    const first = config.periods[0] ?? { arrivals: 8, alphaA: 4.5, alphaB: 4.2, beta: 0.0005 };
    const avgArr =
      config.periods.reduce((acc, p) => acc + p.arrivals, 0) / Math.max(1, config.periods.length);
    const avgBeta =
      config.periods.reduce((acc, p) => acc + p.beta, 0) / Math.max(1, config.periods.length);

    let nextPeriods: PeriodParam[];
    if (kind === 'uniform') {
      nextPeriods = makeUniformPeriods(
        N,
        Number(avgArr.toFixed(2)),
        first.alphaA,
        first.alphaB,
        Number(avgBeta.toFixed(6))
      );
    } else if (kind === 'ramp') {
      nextPeriods = makeLinearPeriods(
        N,
        Number((avgArr * 0.55).toFixed(2)),
        Number((avgArr * 1.45).toFixed(2)),
        first.alphaA,
        first.alphaB,
        Number((avgBeta * 1.25).toFixed(6)),
        Number((avgBeta * 0.72).toFixed(6))
      );
    } else if (kind === 'peak') {
      const denom = Math.max(1, N - 1);
      nextPeriods = Array.from({ length: N }, (_, k) => {
        const t = k / denom;
        const wave = 0.6 + 0.8 * Math.sin(t * Math.PI);
        return {
          arrivals: Number((avgArr * wave).toFixed(2)),
          alphaA: first.alphaA,
          alphaB: first.alphaB,
          beta: Number((avgBeta * (1.15 - 0.3 * t)).toFixed(6)),
        };
      });
    } else {
      nextPeriods = config.periods.map((p) => {
        const jA = 0.85 + Math.random() * 0.3;
        const jB = 0.94 + Math.random() * 0.12;
        return {
          ...p,
          arrivals: Number(Math.max(0.5, p.arrivals * jA).toFixed(2)),
          beta: Number(Math.max(0.00005, p.beta * jB).toFixed(6)),
        };
      });
    }

    onChangeConfig({ ...config, periods: nextPeriods, overrides: undefined });
  };

  const commitCellOverride = () => {
    if (!editingCell) return;
    const val = Number(editingCell.value);
    if (Number.isFinite(val) && val >= 0) {
      const key = `${safePeriod}:${editingCell.ia}:${editingCell.ib}`;
      const prev = config.overrides ?? { demandA: {}, demandB: {} };
      const nextOverrides = {
        demandA: { ...prev.demandA },
        demandB: { ...prev.demandB },
      };
      if (matrixAirline === 'A') nextOverrides.demandA[key] = val;
      else nextOverrides.demandB[key] = val;
      onChangeConfig({ ...config, overrides: nextOverrides });
    }
    setEditingCell(null);
  };

  // Sample up to 12 price levels for readable heatmap if K > 12, or show all if K <= 12
  const K = scenarioData.nLevels;
  const visibleIndices = useMemo(() => {
    if (K <= 12) return Array.from({ length: K }, (_, i) => i);
    const out: number[] = [];
    for (let i = 0; i < 12; i++) {
      out.push(Math.round((i * (K - 1)) / 11));
    }
    return Array.from(new Set(out));
  }, [K]);

  const maxMatrixVal = useMemo(() => {
    let m = 0.001;
    const base = safePeriod * K * K;
    const arr = matrixAirline === 'A' ? scenarioData.demandA : scenarioData.demandB;
    for (let i = 0; i < K * K; i++) {
      if (arr[base + i] > m) m = arr[base + i];
    }
    return m;
  }, [scenarioData, safePeriod, K, matrixAirline]);

  const jsonText = useMemo(() => stringifyScenario(config), [config]);
  const fileName = config.source?.kind === 'file' ? config.source.path : `${slugify(config.name)}.json`;

  return (
    <div className="px-8 py-7 max-w-[1280px] mx-auto space-y-7">
      {/* Заголовок сценария */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-ink">
        <div className="min-w-0 flex-1 basis-[360px]">
          <div className="label-caps flex flex-wrap items-center gap-2">
            <span>Сценарий</span>
            <span className="text-slate-400">·</span>
            <span className="normal-case tracking-normal">{describeSource(config)}</span>
            {isModified && <span className="tag text-air-b">изменён, не сохранён в файл</span>}
          </div>
          <h1 className="mt-1 text-2xl text-slate-950" style={{ textWrap: 'balance' }}>
            {config.name || 'Без названия'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="seg" role="group" aria-label="Модель спроса">
            <button
              type="button"
              aria-pressed={config.mode === 'exact'}
              onClick={() => onChangeConfig({ ...config, mode: 'exact' })}
            >
              Точный спрос
            </button>
            <button
              type="button"
              aria-pressed={config.mode === 'poisson'}
              onClick={() => onChangeConfig({ ...config, mode: 'poisson' })}
            >
              Пуассон
            </button>
          </div>
          {isModified && onRevert && (
            <button type="button" onClick={onRevert} className="btn">
              <RotateCcw className="w-3.5 h-3.5" />
              Как в файле
            </button>
          )}
          <button type="button" onClick={onDuplicate} className="btn">
            <Copy className="w-3.5 h-3.5" />
            Копия
          </button>
          <button
            type="button"
            onClick={() => downloadText(fileName.split('/').pop() ?? fileName, jsonText)}
            className="btn"
            title="Положите файл в app/scenarios/, чтобы сценарий стал частью набора"
          >
            <Download className="w-3.5 h-3.5" />
            Скачать JSON
          </button>
          {onRemove && (
            <button type="button" onClick={onRemove} className="btn">
              <Trash2 className="w-3.5 h-3.5" />
              Убрать
            </button>
          )}
        </div>
      </div>

      {/* Market Parameters + Live Profile Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Core Parameters */}
        <div className="lg:col-span-5 bg-white border border-slate-200 p-5 space-y-4">
          <h2 className="text-lg text-slate-950">Основные параметры рынка</h2>

          <label className="block">
            <span className="block text-xs text-slate-500 mb-1">Название сценария</span>
            <input
              type="text"
              value={config.name}
              onChange={(e) => onChangeConfig({ ...config, name: e.target.value })}
              className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs text-slate-500 mb-1">Мин. цена (₽)</span>
              <input
                type="number"
                min={100}
                step={500}
                value={config.priceMin}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val >= 100 && val < config.priceMax) {
                    onChangeConfig({ ...config, priceMin: val, overrides: undefined });
                  }
                }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-500 mb-1">Макс. цена (₽)</span>
              <input
                type="number"
                min={200}
                step={500}
                value={config.priceMax}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val > config.priceMin) {
                    onChangeConfig({ ...config, priceMax: val, overrides: undefined });
                  }
                }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-500 mb-1">Уровней цен (K)</span>
              <input
                type="number"
                min={3}
                max={36}
                value={config.nLevels}
                onChange={(e) => {
                  const val = Math.max(3, Math.min(36, Math.round(Number(e.target.value) || 12)));
                  onChangeConfig({ ...config, nLevels: val, overrides: undefined });
                }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-500 mb-1">Стартовая цена в T0</span>
              <select
                value={typeof config.startPrice === 'number' ? String(config.startPrice) : config.startPrice}
                onChange={(e) => {
                  const v = e.target.value;
                  onChangeConfig({
                    ...config,
                    startPrice: v === 'max' || v === 'min' ? v : Number(v),
                  });
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
              >
                <option value="max">Максимальная (L{config.nLevels})</option>
                <option value="min">Минимальная (L1)</option>
                <option value={String(Math.floor(config.nLevels / 2))}>
                  Медианная (L{Math.floor(config.nLevels / 2) + 1})
                </option>
              </select>
            </label>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <div className="text-xs text-slate-500 mb-2">Быстрая форма профиля по периодам</div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['uniform', 'Постоянный'],
                  ['ramp', 'Рост к вылету'],
                  ['peak', 'Пик в середине'],
                  ['noise', 'Добавить шум'],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => applyProfileShape(kind)}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 transition-colors cursor-pointer"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Dual Mini Trend Charts */}
        <div className="lg:col-span-7 bg-white border border-slate-200 p-5 flex flex-col justify-between">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-lg text-slate-950">
              Профили спроса по периодам (T0 — T{config.nPeriods - 1})
            </h2>
            <div className="flex items-center gap-4 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-air-a/25 border border-air-a inline-block" />
                Поток λ(k)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-amber-600 inline-block" />
                Эластичность β(k)
              </span>
            </div>
          </div>

          <PeriodProfileSVG periods={config.periods} />

          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
            <span>
              Сумм. приток:{' '}
              {config.periods.reduce((a, b) => a + b.arrivals, 0).toFixed(1)} пасс.
            </span>
            <span>
              Сумм. мест: {config.capacityA + config.capacityB} (A={config.capacityA}, B=
              {config.capacityB})
            </span>
            <span>
              Шаг цены:{' '}
              {Math.round((config.priceMax - config.priceMin) / Math.max(1, config.nLevels - 1)).toLocaleString(
                'ru-RU'
              )}{' '}
              ₽
            </span>
          </div>
        </div>
      </div>

      {/* Period-by-Period Editable Spreadsheet */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="text-lg text-slate-950">
            Таблица параметров по периодам (прямое редактирование)
          </h2>
          <span className="text-xs text-slate-500">
            Изменения мгновенно обновляют модель спроса MNL
          </span>
        </div>

        <div className="bg-white border border-slate-200 overflow-hidden">
          <div className="max-h-[320px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4 font-medium w-24">Период</th>
                  <th className="py-2.5 px-4 font-medium">Ход</th>
                  <th className="py-2.5 px-4 font-medium">Поток покупателей (arrivals)</th>
                  <th className="py-2.5 px-4 font-medium">Привлекательность α_A</th>
                  <th className="py-2.5 px-4 font-medium">Привлекательность α_B</th>
                  <th className="py-2.5 px-4 font-medium">Чувствительность β</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {config.periods.map((p, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/60">
                    <td className="py-1.5 px-4 text-slate-600 font-medium">T{idx}</td>
                    <td className="py-1.5 px-4 text-slate-500">
                      {idx === 0 ? '—' : idx % 2 === 1 ? 'A' : 'B'}
                    </td>
                    <td className="py-1 px-4">
                      <input
                        type="number"
                        step={0.5}
                        min={0}
                        value={p.arrivals}
                        onChange={(e) => updatePeriodCell(idx, 'arrivals', e.target.value)}
                        className="w-28 px-2 py-1 bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
                      />
                    </td>
                    <td className="py-1 px-4">
                      <input
                        type="number"
                        step={0.1}
                        value={p.alphaA}
                        onChange={(e) => updatePeriodCell(idx, 'alphaA', e.target.value)}
                        className="w-24 px-2 py-1 bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
                      />
                    </td>
                    <td className="py-1 px-4">
                      <input
                        type="number"
                        step={0.1}
                        value={p.alphaB}
                        onChange={(e) => updatePeriodCell(idx, 'alphaB', e.target.value)}
                        className="w-24 px-2 py-1 bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
                      />
                    </td>
                    <td className="py-1 px-4">
                      <input
                        type="number"
                        step={0.00005}
                        min={0}
                        value={p.beta}
                        onChange={(e) => updatePeriodCell(idx, 'beta', e.target.value)}
                        className="w-32 px-2 py-1 bg-slate-50 border border-slate-200 focus:outline-none focus:border-air-a focus:bg-white"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Interactive Demand Matrix Heatmap & Cell Editor */}
      <section className="bg-white border border-slate-200 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg text-slate-950">
              Матрица спроса demand_{matrixAirline.toLowerCase()}[T{safePeriod}, цена A, цена B]
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Строки — цена A, столбцы — цена B. Нажмите на любую ячейку, чтобы задать ручное
              значение спроса.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">Период:</span>
              <input
                type="range"
                min={0}
                max={Math.max(0, config.nPeriods - 1)}
                value={safePeriod}
                onChange={(e) => {
                  setInspectPeriod(Number(e.target.value));
                  setEditingCell(null);
                }}
                className="w-28 accent-air-a"
              />
              <span className="font-mono tabular-nums font-medium text-slate-800 w-7">
                T{safePeriod}
              </span>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100">
              <button
                type="button"
                onClick={() => {
                  setMatrixAirline('A');
                  setEditingCell(null);
                }}
                className={`px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  matrixAirline === 'A' ? 'bg-white text-slate-950' : 'text-slate-600'
                }`}
              >
                Спрос A
              </button>
              <button
                type="button"
                onClick={() => {
                  setMatrixAirline('B');
                  setEditingCell(null);
                }}
                className={`px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  matrixAirline === 'B' ? 'bg-white text-slate-950' : 'text-slate-600'
                }`}
              >
                Спрос B
              </button>
            </div>

            {overrideCount > 0 && (
              <button
                type="button"
                onClick={() => onChangeConfig({ ...config, overrides: undefined })}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-700 hover:bg-rose-50 border border-rose-200 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Сбросить правки ({overrideCount})
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11px] font-mono tabular-nums">
            <thead>
              <tr>
                <th className="p-1.5 text-left text-slate-400 font-medium border-b border-slate-200">
                  A \ B
                </th>
                {visibleIndices.map((ib) => (
                  <th
                    key={ib}
                    className="p-1.5 text-right text-slate-500 font-medium border-b border-slate-200 whitespace-nowrap"
                  >
                    {Math.round(scenarioData.prices[ib]).toLocaleString('ru-RU')}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleIndices.map((ia) => (
                <tr key={ia}>
                  <td className="p-1.5 text-slate-600 font-medium border-r border-slate-200 whitespace-nowrap">
                    {Math.round(scenarioData.prices[ia]).toLocaleString('ru-RU')}
                  </td>
                  {visibleIndices.map((ib) => {
                    const idx = safePeriod * K * K + ia * K + ib;
                    const val =
                      matrixAirline === 'A'
                        ? scenarioData.demandA[idx]
                        : scenarioData.demandB[idx];
                    const intensity = Math.min(1, val / maxMatrixVal);
                    const key = `${safePeriod}:${ia}:${ib}`;
                    const isOverridden =
                      matrixAirline === 'A'
                        ? config.overrides?.demandA[key] !== undefined
                        : config.overrides?.demandB[key] !== undefined;
                    const isEditing =
                      editingCell && editingCell.ia === ia && editingCell.ib === ib;

                    const bg =
                      matrixAirline === 'A'
                        ? `color-mix(in srgb, var(--color-air-a) ${(4 + intensity * 30).toFixed(1)}%, transparent)`
                        : `color-mix(in srgb, var(--color-air-b) ${(4 + intensity * 30).toFixed(1)}%, transparent)`;

                    return (
                      <td
                        key={ib}
                        className="p-0.5 border border-white"
                        style={{ backgroundColor: bg }}
                      >
                        {isEditing ? (
                          <input
                            autoFocus
                            type="number"
                            step={config.mode === 'exact' ? 1 : 0.1}
                            min={0}
                            value={editingCell.value}
                            onChange={(e) =>
                              setEditingCell({ ...editingCell, value: e.target.value })
                            }
                            onBlur={commitCellOverride}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitCellOverride();
                              if (e.key === 'Escape') setEditingCell(null);
                            }}
                            className="w-14 px-1 py-0.5 text-right bg-white border border-air-a text-[11px] focus:outline-none"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setEditingCell({
                                ia,
                                ib,
                                value: config.mode === 'exact' ? String(Math.round(val)) : val.toFixed(2),
                              })
                            }
                            className={`w-full px-1.5 py-1 text-right hover:ring-1 hover:ring-air-a cursor-pointer ${
                              isOverridden ? 'font-bold text-slate-950 underline' : 'text-slate-800'
                            }`}
                          >
                            {config.mode === 'exact' ? Math.round(val) : val.toFixed(1)}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Ожидания и файл */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-7">
        <section className="xl:col-span-5">
          <h2 className="text-lg text-slate-950">Проверки (expect)</h2>
          <p className="text-xs text-slate-500 mt-1 mb-3 leading-relaxed">
            Что должно получиться в этом сценарии. После прогона каждая проверка помечается ✓ или ✗
            на вкладке «Результаты», а <span className="font-mono">npm run suite</span> завершится с
            ошибкой, если что-то не выполнилось.
          </p>
          <ExpectEditor
            value={config.expect}
            onChange={(expect) => onChangeConfig({ ...config, expect })}
          />
        </section>

        <section className="xl:col-span-7">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg text-slate-950">Файл сценария</h2>
            <span className="text-xs font-mono text-slate-500">app/scenarios/{fileName}</span>
          </div>
          <p className="text-xs text-slate-500 mt-1 mb-3 leading-relaxed">
            Тот же формат, что у Python-пакета: этот файл можно запустить и через{' '}
            <span className="font-mono">python -m pricing app/scenarios/{fileName}</span>.
            {overrideCount > 0 && ' Ручные правки ячеек (overrides) Python не учитывает.'}
          </p>
          <pre className="text-[11px] leading-[1.55] font-mono bg-white border border-slate-200 p-3 max-h-[360px] overflow-auto whitespace-pre">
            {jsonText}
          </pre>
        </section>
      </div>
    </div>
  );
}

function ExpectEditor({
  value,
  onChange,
}: {
  value: Expectations | undefined;
  onChange: (next: Expectations | undefined) => void;
}) {
  const exp = value ?? {};
  const beats = exp.beats ?? [];
  const [draft, setDraft] = useState<[StrategyId, StrategyId]>(['dp_nash', 'undercut']);

  const commit = (next: Expectations) => {
    const clean: Expectations = {};
    if (next.leader) clean.leader = next.leader;
    if (next.beats?.length) clean.beats = next.beats;
    onChange(clean.leader || clean.beats ? clean : undefined);
  };

  return (
    <div className="border border-slate-200 bg-white text-xs divide-y divide-slate-200">
      <label className="flex items-center justify-between gap-3 px-3 py-2.5">
        <span className="text-slate-700">Лидер сценария</span>
        <select
          value={exp.leader ?? ''}
          onChange={(e) => commit({ ...exp, leader: (e.target.value || undefined) as StrategyId | undefined })}
          className="field max-w-[220px]"
        >
          <option value="">— не проверять —</option>
          {STRATEGIES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>

      {beats.map(([x, y], i) => (
        <div key={`${x}-${y}-${i}`} className="flex items-center justify-between gap-3 px-3 py-2">
          <span>
            <span className="font-medium text-slate-900">{STRATEGY_MAP[x].name}</span>
            <span className="text-slate-500"> обыгрывает </span>
            <span className="font-medium text-slate-900">{STRATEGY_MAP[y].name}</span>
          </span>
          <button
            type="button"
            onClick={() => commit({ ...exp, beats: beats.filter((_, j) => j !== i) })}
            className="text-slate-500 hover:text-rose-700 cursor-pointer"
            aria-label="Удалить проверку"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 bg-slate-50">
        <select
          value={draft[0]}
          onChange={(e) => setDraft([e.target.value as StrategyId, draft[1]])}
          className="field w-auto"
        >
          {STRATEGIES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <span className="text-slate-500">обыгрывает</span>
        <select
          value={draft[1]}
          onChange={(e) => setDraft([draft[0], e.target.value as StrategyId])}
          className="field w-auto"
        >
          {STRATEGIES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={draft[0] === draft[1]}
          onClick={() => commit({ ...exp, beats: [...beats, draft] })}
          className="btn"
        >
          Добавить
        </button>
      </div>
    </div>
  );
}

function PeriodProfileSVG({ periods }: { periods: PeriodParam[] }) {
  const width = 620;
  const height = 164;
  const pad = { top: 14, right: 44, bottom: 24, left: 38 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const n = Math.max(1, periods.length);
  const maxArr = Math.max(...periods.map((p) => p.arrivals), 1) * 1.15;
  const minBeta = Math.min(...periods.map((p) => p.beta));
  const maxBeta = Math.max(...periods.map((p) => p.beta));
  const betaSpan = Math.max(maxBeta - minBeta, maxBeta * 0.25, 0.0001);
  const bLow = Math.max(0, minBeta - betaSpan * 0.2);
  const bHigh = maxBeta + betaSpan * 0.2;

  const barW = Math.max(4, innerW / n - 4);
  const xCenter = (i: number) => pad.left + ((i + 0.5) / n) * innerW;
  const yArr = (v: number) => pad.top + innerH - (v / maxArr) * innerH;
  const yBeta = (v: number) => pad.top + innerH - ((v - bLow) / (bHigh - bLow)) * innerH;

  const betaPath = periods
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xCenter(i)} ${yBeta(p.beta)}`)
    .join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[164px]">
      {[0, 0.5, 1].map((f, idx) => {
        const y = pad.top + innerH * (1 - f);
        return (
          <g key={idx}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y}
              y2={y}
              stroke="var(--color-slate-200)"
              strokeWidth="1"
            />
            <text
              x={pad.left - 6}
              y={y + 3}
              textAnchor="end"
              className="fill-slate-400 text-[10px] font-mono"
            >
              {(maxArr * f).toFixed(0)}
            </text>
            <text
              x={width - pad.right + 6}
              y={y + 3}
              textAnchor="start"
              className="fill-amber-600 text-[10px] font-mono"
            >
              {((bLow + (bHigh - bLow) * f) * 10000).toFixed(1)}e-4
            </text>
          </g>
        );
      })}

      {/* Arrivals bars */}
      {periods.map((p, i) => {
        const y = yArr(p.arrivals);
        const h = Math.max(1, pad.top + innerH - y);
        return (
          <rect
            key={i}
            x={xCenter(i) - barW / 2}
            y={y}
            width={barW}
            height={h}
            rx={1.5}
            fill="color-mix(in srgb, var(--color-air-a) 22%, transparent)"
            stroke="var(--color-air-a)"
            strokeWidth="0.75"
          />
        );
      })}

      {/* Beta curve */}
      <path d={betaPath} fill="none" stroke="var(--color-air-b)" strokeWidth="2" />
      {periods.map((p, i) => (
        <circle key={i} cx={xCenter(i)} cy={yBeta(p.beta)} r="2.5" fill="var(--color-air-b)" />
      ))}

      {/* X labels */}
      {periods.map((_, i) => {
        if (n > 16 && i % 2 !== 0 && i !== n - 1) return null;
        return (
          <text
            key={i}
            x={xCenter(i)}
            y={height - 6}
            textAnchor="middle"
            className="fill-slate-400 text-[10px] font-mono"
          >
            T{i}
          </text>
        );
      })}
    </svg>
  );
}
