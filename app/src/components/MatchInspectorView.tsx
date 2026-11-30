import { useMemo, useState } from 'react';
import { ArrowLeft, Dices, Download, FileSpreadsheet } from 'lucide-react';
import { STRATEGY_MAP } from '../engine/baselines';
import { MatchResult, StepRecord, TournamentResult } from '../engine/types';
import { downloadJSON, exportMatchCSV, formatMoney } from '../utils/export';

interface MatchInspectorViewProps {
  tournament: TournamentResult | null;
  selectedMatchId: string | null;
  onSelectMatch: (id: string) => void;
  onBackToTournament: () => void;
  onRerollPoissonSample: (match: MatchResult) => void;
  isRerolling: boolean;
}

type ChartMetric = 'prices' | 'seats' | 'revenue';

export function MatchInspectorView({
  tournament,
  selectedMatchId,
  onSelectMatch,
  onBackToTournament,
  onRerollPoissonSample,
  isRerolling,
}: MatchInspectorViewProps) {
  const [chartMetric, setChartMetric] = useState<ChartMetric>('prices');
  const [hoverPeriod, setHoverPeriod] = useState<number | null>(null);

  const match = useMemo(() => {
    if (!tournament || tournament.matches.length === 0) return null;
    return (
      tournament.matches.find((m) => m.id === selectedMatchId) ?? tournament.matches[0]
    );
  }, [tournament, selectedMatchId]);

  if (!tournament || !match) {
    return (
      <div className="p-8 max-w-[1200px] mx-auto">
        <div className="bg-white border border-slate-200 p-12 text-center mt-8">
          <h1 className="text-xl font-bold text-slate-950">Нет матчей для разбора</h1>
          <p className="text-sm text-slate-500 mt-2">
            Сначала запустите прогон, чтобы увидеть пошаговые ходы игроков и
            траектории цен.
          </p>
        </div>
      </div>
    );
  }

  const sc = tournament.roundScenarios[(match.round ?? 1) - 1] ?? tournament.scenarioConfig;
  const nameA = STRATEGY_MAP[match.strategyA].name;
  const nameB = STRATEGY_MAP[match.strategyB].name;
  const steps = match.steps;
  const delta = match.revenueA - match.revenueB;

  return (
    <div className="p-8 max-w-[1280px] mx-auto space-y-6">
      {/* Top Row: Back + Match Switcher + Export */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-ink">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToTournament}
            className="btn shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            К результатам
          </button>

          <select
            aria-label="Выбрать матч"
            value={match.id}
            onChange={(e) => {
              setHoverPeriod(null);
              onSelectMatch(e.target.value);
            }}
            className="field !text-sm !py-1.5 max-w-[520px]"
          >
            {tournament.roundScenarios.map((rs, ri) => (
              <optgroup key={ri} label={rs.name}>
                {tournament.matches
                  .filter((m) => (m.round ?? 1) === ri + 1)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {STRATEGY_MAP[m.strategyA].name} (A) против {STRATEGY_MAP[m.strategyB].name} (B)
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {sc.mode === 'poisson' && (
            <button
              type="button"
              disabled={isRerolling}
              onClick={() => onRerollPoissonSample(match)}
              className="btn"
            >
              <Dices className="w-3.5 h-3.5" />
              {isRerolling ? 'Генерация…' : 'Новая случайная партия'}
            </button>
          )}
          <button
            type="button"
            onClick={() => exportMatchCSV(match, sc.name)}
            className="btn"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
            Скачать ходы CSV
          </button>
          <button
            type="button"
            onClick={() => downloadJSON(`match_${match.id}.json`, { scenario: sc, match })}
            className="btn"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            JSON
          </button>
        </div>
      </div>

      {/* Match Scenario Context Line */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 -mt-2">
        <span className="font-medium text-slate-700">Сценарий: {sc.name}</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">
          Места A={sc.capacityA}, B={sc.capacityB} · Цены {sc.priceMin}–{sc.priceMax} ₽ ({sc.nLevels} ур.) · {sc.nPeriods} пер.
        </span>
      </div>

      {/* Match KPI Comparison Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 bg-white border border-slate-200 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* Player A */}
        <div className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono font-semibold text-air-a">
              ИГРОК A · ходит в нечётных T
            </span>
            {match.winner === 'A' && (
              <span className="text-xs font-medium text-emerald-700">Победитель</span>
            )}
          </div>
          <div className="text-lg font-bold text-slate-950 mt-1">{nameA}</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-950 mt-2">
            {formatMoney(match.revenueA)}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1.5 space-y-0.5">
            {match.mc ? (
              <div>
                МК ({match.mc.nSims} парт.): ±{Math.round(match.mc.seA).toLocaleString('ru-RU')} ₽ ·
                партия #{match.seed}: {formatMoney(match.sampleRevenueA)}
              </div>
            ) : null}
            <div>
              Продано {match.soldA} из {sc.capacityA} (остаток {match.leftA}) · ср. цена{' '}
              {formatMoney(match.avgPriceA)}
            </div>
          </div>
        </div>

        {/* Center Delta / Context */}
        <div className="p-5 flex flex-col justify-center bg-slate-50/50">
          <div className="text-xs text-slate-500">Разница прибыли (A − B)</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              delta > 0 ? 'text-air-a' : delta < 0 ? 'text-air-b' : 'text-slate-700'
            }`}
          >
            {delta > 0 ? '+' : ''}
            {formatMoney(delta)}
          </div>
          <div className="text-xs text-slate-500 mt-2 space-y-1">
            <div>
              Суммарная прибыль рынка:{' '}
              <span className="font-mono tabular-nums text-slate-800">
                {formatMoney(match.revenueA + match.revenueB)}
              </span>
            </div>
            {match.mc && (
              <div className="font-mono tabular-nums">
                Доля побед: A {(match.mc.winRateA * 100).toFixed(1)}% · B{' '}
                {(match.mc.winRateB * 100).toFixed(1)}%
              </div>
            )}
          </div>
        </div>

        {/* Player B */}
        <div className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono font-semibold text-air-b">
              ИГРОК B · ходит в чётных T
            </span>
            {match.winner === 'B' && (
              <span className="text-xs font-medium text-emerald-700">Победитель</span>
            )}
          </div>
          <div className="text-lg font-bold text-slate-950 mt-1">{nameB}</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-950 mt-2">
            {formatMoney(match.revenueB)}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1.5 space-y-0.5">
            {match.mc ? (
              <div>
                МК ({match.mc.nSims} парт.): ±{Math.round(match.mc.seB).toLocaleString('ru-RU')} ₽ ·
                партия #{match.seed}: {formatMoney(match.sampleRevenueB)}
              </div>
            ) : null}
            <div>
              Продано {match.soldB} из {sc.capacityB} (остаток {match.leftB}) · ср. цена{' '}
              {formatMoney(match.avgPriceB)}
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Trajectory Chart */}
      <section className="bg-white border border-slate-200 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-4">
            <h2 className="text-lg text-slate-950">Динамика партии по периодам</h2>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-air-a inline-block" />
                A: {nameA}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-air-b inline-block" />
                B: {nameB}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100">
            {(
              [
                ['prices', 'Цены (₽)'],
                ['seats', 'Остатки мест'],
                ['revenue', 'Накопленная прибыль'],
              ] as Array<[ChartMetric, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setChartMetric(key)}
                className={`px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  chartMetric === key
                    ? 'bg-white text-slate-950'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <TrajectorySVGChart
          steps={steps}
          metric={chartMetric}
          priceMin={sc.priceMin}
          priceMax={sc.priceMax}
          maxCap={Math.max(sc.capacityA, sc.capacityB)}
          hoverPeriod={hoverPeriod}
          onHoverPeriod={setHoverPeriod}
          nameA={nameA}
          nameB={nameB}
        />
      </section>

      {/* Full Step-by-Step Moves Table */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="text-lg text-slate-950">
            Пошаговый протокол ходов обоих игроков
            {sc.mode === 'poisson' && (
              <span className="ml-2 text-xs font-normal font-mono text-slate-500">
                (случайная партия, seed={match.seed})
              </span>
            )}
          </h2>
          <span className="text-xs text-slate-500">
            Наведение на строку подсвечивает период на графике
          </span>
        </div>

        <div className="bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-slate-500">
                <th className="py-2.5 px-3 font-medium">Период</th>
                <th className="py-2.5 px-3 font-medium text-center">Ход</th>
                <th className="py-2.5 px-3 font-medium text-right text-air-a">Цена A (ур.)</th>
                <th className="py-2.5 px-3 font-medium text-right text-air-b">Цена B (ур.)</th>
                <th className="py-2.5 px-3 font-medium text-right">Места A / B</th>
                <th className="py-2.5 px-3 font-medium text-right">Спрос A / B</th>
                <th className="py-2.5 px-3 font-medium text-right">Прод. A / B</th>
                <th className="py-2.5 px-3 font-medium text-right">Выручка шаг A</th>
                <th className="py-2.5 px-3 font-medium text-right">Выручка шаг B</th>
                <th className="py-2.5 px-3 font-medium text-right">Итого A</th>
                <th className="py-2.5 px-3 font-medium text-right">Итого B</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {steps.map((s) => {
                const isHovered = hoverPeriod === s.period;
                const dA = s.levelA - s.prevLevelA;
                const dB = s.levelB - s.prevLevelB;
                const movedA = s.mover === 'A' && s.seatsA > 0;
                const movedB = s.mover === 'B' && s.seatsB > 0;

                return (
                  <tr
                    key={s.period}
                    onMouseEnter={() => setHoverPeriod(s.period)}
                    onMouseLeave={() => setHoverPeriod(null)}
                    className={`transition-colors ${
                      isHovered ? 'bg-air-a/[0.06]' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="py-2 px-3 text-slate-600">T{s.period}</td>
                    <td className="py-2 px-3 text-center font-semibold">
                      {s.mover === 'A' ? (
                        <span className="text-air-a">A</span>
                      ) : s.mover === 'B' ? (
                        <span className="text-air-b">B</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td
                      className={`py-2 px-3 text-right ${
                        movedA ? 'font-semibold text-slate-950 bg-air-a/[0.05]' : 'text-slate-700'
                      }`}
                    >
                      {Math.round(s.priceA).toLocaleString('ru-RU')}
                      <span className="text-[10px] text-slate-400 ml-1">L{s.levelA + 1}</span>
                      {movedA && dA !== 0 && (
                        <span
                          className={`ml-1 text-[10px] ${
                            dA > 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {dA > 0 ? `↑${dA}` : `↓${Math.abs(dA)}`}
                        </span>
                      )}
                    </td>
                    <td
                      className={`py-2 px-3 text-right ${
                        movedB ? 'font-semibold text-slate-950 bg-air-b/[0.08]' : 'text-slate-700'
                      }`}
                    >
                      {Math.round(s.priceB).toLocaleString('ru-RU')}
                      <span className="text-[10px] text-slate-400 ml-1">L{s.levelB + 1}</span>
                      {movedB && dB !== 0 && (
                        <span
                          className={`ml-1 text-[10px] ${
                            dB > 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {dB > 0 ? `↑${dB}` : `↓${Math.abs(dB)}`}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-600">
                      {s.seatsA} / {s.seatsB}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-500">
                      {Number.isInteger(s.demandA) ? s.demandA : s.demandA.toFixed(1)} /{' '}
                      {Number.isInteger(s.demandB) ? s.demandB : s.demandB.toFixed(1)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-800">
                      {s.soldA} / {s.soldB}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-700">
                      {Math.round(s.revenueA).toLocaleString('ru-RU')}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-700">
                      {Math.round(s.revenueB).toLocaleString('ru-RU')}
                    </td>
                    <td className="py-2 px-3 text-right font-medium text-air-a">
                      {Math.round(s.cumRevenueA).toLocaleString('ru-RU')}
                    </td>
                    <td className="py-2 px-3 text-right font-medium text-air-b">
                      {Math.round(s.cumRevenueB).toLocaleString('ru-RU')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-mono tabular-nums font-semibold text-slate-950">
                <td className="py-2.5 px-3" colSpan={6}>
                  Итого за партию
                </td>
                <td className="py-2.5 px-3 text-right">
                  {match.soldA} / {match.soldB}
                </td>
                <td className="py-2.5 px-3 text-right" colSpan={2} />
                <td className="py-2.5 px-3 text-right text-air-a">
                  {formatMoney(match.sampleRevenueA)}
                </td>
                <td className="py-2.5 px-3 text-right text-air-b">
                  {formatMoney(match.sampleRevenueB)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}

interface TrajectorySVGChartProps {
  steps: StepRecord[];
  metric: ChartMetric;
  priceMin: number;
  priceMax: number;
  maxCap: number;
  hoverPeriod: number | null;
  onHoverPeriod: (p: number | null) => void;
  nameA: string;
  nameB: string;
}

function TrajectorySVGChart({
  steps,
  metric,
  priceMin,
  priceMax,
  maxCap,
  hoverPeriod,
  onHoverPeriod,
  nameA,
  nameB,
}: TrajectorySVGChartProps) {
  const width = 960;
  const height = 270;
  const pad = { top: 18, right: 24, bottom: 34, left: 74 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const n = steps.length;
  const getValA = (s: StepRecord) =>
    metric === 'prices' ? s.priceA : metric === 'seats' ? s.seatsA : s.cumRevenueA;
  const getValB = (s: StepRecord) =>
    metric === 'prices' ? s.priceB : metric === 'seats' ? s.seatsB : s.cumRevenueB;

  let yMin = 0;
  let yMax = 100;
  if (metric === 'prices') {
    yMin = Math.max(0, priceMin - (priceMax - priceMin) * 0.05);
    yMax = priceMax + (priceMax - priceMin) * 0.05;
  } else if (metric === 'seats') {
    yMin = 0;
    yMax = Math.max(5, maxCap);
  } else {
    yMin = 0;
    const maxRev = Math.max(
      ...steps.map((s) => Math.max(s.cumRevenueA, s.cumRevenueB)),
      1000
    );
    yMax = maxRev * 1.08;
  }

  const xScale = (idx: number) =>
    pad.left + (n <= 1 ? innerW / 2 : (idx / (n - 1)) * innerW);
  const yScale = (val: number) =>
    pad.top + innerH - ((val - yMin) / Math.max(1e-9, yMax - yMin)) * innerH;

  const buildPath = (getter: (s: StepRecord) => number) => {
    if (steps.length === 0) return '';
    if (metric === 'prices') {
      // Crisp step-line for discrete period pricing
      return steps
        .map((s, i) => {
          const x = xScale(i);
          const y = yScale(getter(s));
          if (i === 0) return `M ${x} ${y}`;
          const prevY = yScale(getter(steps[i - 1]));
          return `L ${x} ${prevY} L ${x} ${y}`;
        })
        .join(' ');
    }
    return steps
      .map((s, i) => `${i === 0 ? 'M' : 'L'} ${xScale(i)} ${yScale(getter(s))}`)
      .join(' ');
  };

  const yTicks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);
  const hoveredStep = hoverPeriod !== null ? steps[hoverPeriod] : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[270px] select-none cursor-crosshair"
        onMouseLeave={() => onHoverPeriod(null)}
      >
        {/* Grid lines */}
        {yTicks.map((tick, idx) => {
          const y = yScale(tick);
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
                x={pad.left - 10}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 text-[11px] font-mono"
              >
                {metric === 'seats'
                  ? Math.round(tick)
                  : Math.round(tick).toLocaleString('ru-RU')}
              </text>
            </g>
          );
        })}

        {/* X axis labels */}
        {steps.map((s, i) => {
          const showLabel = n <= 20 || i % 2 === 0 || i === n - 1;
          if (!showLabel) return null;
          return (
            <text
              key={s.period}
              x={xScale(i)}
              y={height - 10}
              textAnchor="middle"
              className="fill-slate-400 text-[11px] font-mono"
            >
              T{s.period}
            </text>
          );
        })}

        {/* Series paths */}
        <path d={buildPath(getValA)} fill="none" stroke="var(--color-air-a)" strokeWidth="2.2" />
        <path
          d={buildPath(getValB)}
          fill="none"
          stroke="var(--color-air-b)"
          strokeWidth="2.2"
          strokeDasharray={metric === 'prices' ? '6 3' : undefined}
        />

        {/* Points */}
        {steps.map((s, i) => (
          <g key={s.period}>
            <circle
              cx={xScale(i)}
              cy={yScale(getValA(s))}
              r={hoverPeriod === i ? 4.5 : s.mover === 'A' ? 3 : 2}
              fill="var(--color-air-a)"
            />
            <circle
              cx={xScale(i)}
              cy={yScale(getValB(s))}
              r={hoverPeriod === i ? 4.5 : s.mover === 'B' ? 3 : 2}
              fill="var(--color-air-b)"
            />
          </g>
        ))}

        {/* Active Crosshair */}
        {hoverPeriod !== null && hoveredStep && (
          <line
            x1={xScale(hoverPeriod)}
            x2={xScale(hoverPeriod)}
            y1={pad.top}
            y2={height - pad.bottom}
            stroke="var(--color-slate-400)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {/* Invisible hover columns */}
        {steps.map((s, i) => {
          const stepW = n > 1 ? innerW / (n - 1) : innerW;
          const x = Math.max(pad.left, xScale(i) - stepW / 2);
          return (
            <rect
              key={s.period}
              x={x}
              y={pad.top}
              width={stepW}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => onHoverPeriod(i)}
            />
          );
        })}
      </svg>

      {/* Compact Hover HUD */}
      {hoveredStep && (
        <div className="mt-2 px-3 py-2 bg-slate-50 border border-slate-200 text-xs font-mono tabular-nums flex flex-wrap items-center justify-between gap-4">
          <div className="text-slate-700 font-semibold">
            Период T{hoveredStep.period} ·{' '}
            {hoveredStep.mover === '-'
              ? 'Стартовые цены'
              : `Ход игрока ${hoveredStep.mover}`}
          </div>
          <div className="flex items-center gap-5">
            <span className="text-air-a">
              A ({nameA}):{' '}
              {metric === 'seats'
                ? `${hoveredStep.seatsA} мест (прод. ${hoveredStep.soldA})`
                : formatMoney(getValA(hoveredStep))}
            </span>
            <span className="text-air-b">
              B ({nameB}):{' '}
              {metric === 'seats'
                ? `${hoveredStep.seatsB} мест (прод. ${hoveredStep.soldB})`
                : formatMoney(getValB(hoveredStep))}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
