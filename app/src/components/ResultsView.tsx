import { useMemo, useState } from 'react';
import { Check, Copy, Download, FileSpreadsheet, Play } from 'lucide-react';
import { STRATEGY_MAP } from '../engine/baselines';
import { describeSource } from '../engine/scenarioFile';
import { headToHead, scenarioStandings, SuiteProgress } from '../engine/suite';
import { RunLogEntry, StrategyId, TournamentResult } from '../engine/types';
import {
  downloadJSON,
  exportAllMovesCSV,
  exportStandingsCSV,
  formatMoney,
  formatRunDate,
  formatTournamentTextReport,
} from '../utils/export';

interface ResultsViewProps {
  result: TournamentResult | null;
  isRunning: boolean;
  progress: SuiteProgress | null;
  liveLog: RunLogEntry[];
  error: string | null;
  isDirty: boolean;
  canRun: boolean;
  onRun: () => void;
  onInspectMatch: (matchId: string) => void;
  onOpenScenario: (scenarioIndex: number) => void;
}

const money = (v: number) => Math.round(v).toLocaleString('ru-RU');

export function ResultsView(props: ResultsViewProps) {
  const { result, isRunning, progress, liveLog, error } = props;

  if (isRunning) {
    const pct = progress
      ? Math.round(
          ((progress.scenarioIndex +
            (progress.phase === 'dp' ? 0.5 * (progress.done / Math.max(1, progress.total)) : 0.5 + 0.5 * (progress.done / Math.max(1, progress.total)))) /
            progress.scenarioCount) *
            100
        )
      : 2;
    return (
      <div className="px-8 py-7 max-w-[1100px] mx-auto">
        <div className="flex items-baseline justify-between pb-3 border-b border-ink">
          <h1 className="text-2xl text-slate-950">Идёт прогон…</h1>
          <span className="font-mono text-xs text-slate-500">
            {progress
              ? `сценарий ${progress.scenarioIndex + 1} из ${progress.scenarioCount} · ${
                  progress.phase === 'dp' ? `ДП ${progress.done}/${progress.total}` : `матчи ${progress.done}/${progress.total}`
                }`
              : 'подготовка'}
          </span>
        </div>
        <div className="h-1.5 bg-slate-200 mt-4">
          <div className="h-full bg-ink transition-all duration-150" style={{ width: `${pct}%` }} />
        </div>
        <RunLog entries={liveLog} className="mt-6" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-8 py-7 max-w-[1100px] mx-auto">
        <h1 className="text-2xl text-rose-800 pb-3 border-b border-rose-700">Прогон упал с ошибкой</h1>
        <p className="mt-4 font-mono text-sm text-rose-800">{error}</p>
        {liveLog.length > 0 && <RunLog entries={liveLog} className="mt-6" />}
      </div>
    );
  }

  if (!result) {
    return (
      <div className="px-8 py-7 max-w-[1100px] mx-auto">
        <h1 className="text-2xl text-slate-950 pb-3 border-b border-ink">Результатов пока нет</h1>
        <p className="mt-4 text-sm text-slate-600 max-w-xl leading-relaxed">
          Отметьте сценарии и стратегии слева и нажмите «Запустить». Каждый сценарий — отдельный
          рынок, на котором разыгрываются все пары стратегий.
        </p>
        <button type="button" disabled={!props.canRun} onClick={props.onRun} className="btn btn-primary mt-5">
          <Play className="w-3.5 h-3.5 fill-current" />
          Запустить
        </button>
      </div>
    );
  }

  return <ResultsBody {...props} result={result} />;
}

function ResultsBody({
  result,
  isDirty,
  canRun,
  onRun,
  onInspectMatch,
  onOpenScenario,
}: ResultsViewProps & { result: TournamentResult }) {
  const [copied, setCopied] = useState(false);
  const [scenarioFilter, setScenarioFilter] = useState<number | 'all'>('all');
  const [strategyFilter, setStrategyFilter] = useState<StrategyId | 'all'>('all');

  const scenarios = result.roundScenarios;
  const order = result.standings.map((r) => r.strategyId);
  const perScenario = useMemo(
    () => scenarios.map((_, i) => scenarioStandings(result, i)),
    [result, scenarios]
  );
  const maxAvgRev = Math.max(...result.standings.map((s) => s.avgRevenue), 1);
  const failed = result.checks.filter((c) => c.status === 'fail');
  const passed = result.checks.filter((c) => c.status === 'pass');

  const filteredMatches = result.matches.filter(
    (m) =>
      (scenarioFilter === 'all' || (m.round ?? 1) === scenarioFilter + 1) &&
      (strategyFilter === 'all' || m.strategyA === strategyFilter || m.strategyB === strategyFilter)
  );

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(formatTournamentTextReport(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* буфер обмена недоступен */
    }
  };

  return (
    <div className="px-8 py-7 max-w-[1280px] mx-auto space-y-6">
      {/* Заголовок */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-3 border-b border-ink">
        <div>
          <div className="label-caps">
            Прогон {result.origin === 'cli' ? 'из npm run suite' : 'в браузере'} · {formatRunDate(result.createdAt)}
          </div>
          <h1 className="text-2xl text-slate-950 mt-1">Результаты</h1>
          <p className="text-xs font-mono text-slate-500 mt-1">
            {scenarios.length} сцен. · {result.strategies.length} стратегий · {result.matches.length} матчей ·{' '}
            {result.options.format === 'unique_pairs' ? 'пары один раз' : 'со сменой сторон'} · seed {result.options.seed}
            {scenarios.some((s) => s.mode === 'poisson') ? ` · МК ${result.options.mcSims}` : ''} ·{' '}
            {result.totalSeconds.toFixed(2)} с
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className="btn" onClick={() => exportStandingsCSV(result)}>
            <FileSpreadsheet className="w-3.5 h-3.5" /> Рейтинг CSV
          </button>
          <button type="button" className="btn" onClick={() => exportAllMovesCSV(result)}>
            <FileSpreadsheet className="w-3.5 h-3.5" /> Все ходы CSV
          </button>
          <button type="button" className="btn" onClick={() => downloadJSON(`aeronash_${result.id}.json`, result)}>
            <Download className="w-3.5 h-3.5" /> Прогон JSON
          </button>
          <button type="button" className="btn" onClick={copyReport}>
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Скопировано' : 'Текстом'}
          </button>
        </div>
      </div>

      {isDirty && (
        <div className="flex items-center justify-between gap-4 px-4 py-2.5 border border-air-b/50 bg-amber-50 text-xs text-amber-900">
          <span>Набор сценариев, стратегии или параметры изменились с момента этого прогона.</span>
          <button type="button" disabled={!canRun} onClick={onRun} className="btn btn-primary">
            Пересчитать
          </button>
        </div>
      )}

      {/* Проверки */}
      {result.checks.length > 0 && (
        <section className="panel">
          <SectionHead
            title="Проверки"
            note={
              <span className={failed.length ? 'text-rose-700' : 'text-emerald-700'}>
                {passed.length} ✓ · {failed.length} ✗
                {result.checks.length - passed.length - failed.length > 0 &&
                  ` · ${result.checks.length - passed.length - failed.length} пропущено`}
              </span>
            }
          />
          <table className="data-table">
            <thead>
              <tr>
                <th className="w-8" />
                <th>Сценарий</th>
                <th>Ожидание</th>
                <th>Что получилось</th>
              </tr>
            </thead>
            <tbody>
              {[...result.checks]
                .sort((a, b) => rankStatus(a.status) - rankStatus(b.status))
                .map((c, i) => (
                  <tr key={i} className={c.status === 'fail' ? 'bg-rose-50' : ''}>
                    <td
                      className={`font-mono font-semibold ${
                        c.status === 'pass' ? 'text-emerald-700' : c.status === 'fail' ? 'text-rose-700' : 'text-slate-400'
                      }`}
                    >
                      {c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '–'}
                    </td>
                    <td>
                      <button type="button" className="hover:underline cursor-pointer text-left" onClick={() => onOpenScenario(c.scenarioIndex)}>
                        {c.scenarioName}
                      </button>
                    </td>
                    <td>{c.label}</td>
                    <td className="font-mono text-slate-600">{c.detail}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Сводный рейтинг */}
      <section className="panel">
        <SectionHead title="Сводный рейтинг" note="средняя выручка за матч по всем сценариям" />
        <table className="data-table">
          <thead>
            <tr>
              <th className="w-10">#</th>
              <th>Стратегия</th>
              <th className="text-right">Ср. выручка</th>
              <th className="w-48" />
              <th className="text-right">В / Н / П</th>
              <th className="text-right">Ср. остаток</th>
              <th className="text-right">Загрузка</th>
              <th className="text-right">Ср. билет</th>
            </tr>
          </thead>
          <tbody>
            {result.standings.map((row) => (
              <tr key={row.strategyId}>
                <td className="font-mono text-slate-500">{row.rank}</td>
                <td>
                  <button
                    type="button"
                    className="font-medium text-slate-950 hover:underline cursor-pointer"
                    onClick={() => setStrategyFilter(row.strategyId)}
                    title="Показать матчи этой стратегии"
                  >
                    {row.name}
                  </button>
                  <span className="ml-2 text-[11px] text-slate-500">{STRATEGY_MAP[row.strategyId].category}</span>
                </td>
                <td className="text-right font-mono tabular-nums font-semibold">{formatMoney(row.avgRevenue)}</td>
                <td>
                  <div className="h-[6px] bg-slate-200">
                    <div
                      className={row.rank === 1 ? 'h-full bg-ink' : 'h-full bg-slate-400'}
                      style={{ width: `${Math.max(3, (row.avgRevenue / maxAvgRev) * 100)}%` }}
                    />
                  </div>
                </td>
                <td className="text-right font-mono tabular-nums">
                  {row.wins} / {row.draws} / {row.losses}
                </td>
                <td className="text-right font-mono tabular-nums">{row.avgLeftover.toFixed(1)}</td>
                <td className="text-right font-mono tabular-nums">{row.avgLoadFactor.toFixed(0)}%</td>
                <td className="text-right font-mono tabular-nums">{formatMoney(row.avgSoldPrice)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* По сценариям */}
      <section className="panel">
        <SectionHead
          title="По сценариям"
          note="средняя выручка стратегии в сценарии, ₽; подчёркнут лидер сценария; клик по строке — её матчи"
        />
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Сценарий</th>
                {order.map((id) => (
                  <th key={id} className="text-right">
                    {STRATEGY_MAP[id].shortName}
                  </th>
                ))}
                {result.scenarioInfo.some((i) => i.dpExpectedA !== null) && <th className="text-right">ДП: A / B</th>}
                <th className="text-center">Пров.</th>
              </tr>
            </thead>
            <tbody>
              {scenarios.map((sc, si) => {
                const local = perScenario[si];
                const byId = new Map(local.map((r) => [r.strategyId, r]));
                const info = result.scenarioInfo[si];
                const checks = result.checks.filter((c) => c.scenarioIndex === si);
                const bad = checks.some((c) => c.status === 'fail');
                const selected = scenarioFilter === si;
                return (
                  <tr
                    key={si}
                    onClick={() => setScenarioFilter(selected ? 'all' : si)}
                    className={`cursor-pointer ${selected ? '!bg-amber-50 outline outline-2 -outline-offset-2 outline-ink' : 'hover:!bg-slate-100'}`}
                  >
                    <td className="max-w-[300px]">
                      <div className="truncate font-medium text-slate-900">{sc.name}</div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        {describeSource(sc)} · {sc.mode === 'exact' ? 'точный' : 'пуассон'} · {sc.capacityA}/{sc.capacityB} мест
                      </div>
                    </td>
                    {order.map((id) => {
                      const r = byId.get(id);
                      return (
                        <td
                          key={id}
                          className={`text-right font-mono tabular-nums ${
                            r?.rank === 1 ? 'font-semibold text-slate-950 underline decoration-2 underline-offset-4' : 'text-slate-700'
                          }`}
                        >
                          {r ? money(r.avgRevenue) : '—'}
                        </td>
                      );
                    })}
                    {result.scenarioInfo.some((i) => i.dpExpectedA !== null) && (
                      <td className="text-right font-mono tabular-nums text-slate-500 text-[11px]">
                        {info?.dpExpectedA !== null && info?.dpExpectedA !== undefined
                          ? `${money(info.dpExpectedA)} / ${money(info.dpExpectedB ?? 0)}`
                          : '—'}
                      </td>
                    )}
                    <td className={`text-center font-mono ${bad ? 'text-rose-700' : checks.length ? 'text-emerald-700' : 'text-slate-400'}`}>
                      {checks.length ? (bad ? '✗' : '✓') : '·'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Матчи */}
      <section className="panel">
        <div className="panel-head">
          <SectionHead title="Матчи" note="клик — графики и ход партии" inline />
          <div className="flex items-center gap-2 text-xs">
            <select
              aria-label="Фильтр по сценарию"
              value={scenarioFilter}
              onChange={(e) => setScenarioFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              className="field w-auto max-w-[260px]"
            >
              <option value="all">Все сценарии</option>
              {scenarios.map((s, i) => (
                <option key={i} value={i}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Фильтр по стратегии"
              value={strategyFilter}
              onChange={(e) => setStrategyFilter(e.target.value as StrategyId | 'all')}
              className="field w-auto"
            >
              <option value="all">Все стратегии</option>
              {order.map((id) => (
                <option key={id} value={id}>
                  {STRATEGY_MAP[id].name}
                </option>
              ))}
            </select>
            <span className="font-mono text-slate-500 whitespace-nowrap">
              {filteredMatches.length} / {result.matches.length}
            </span>
          </div>
        </div>
        <div className="max-h-[520px] overflow-y-auto">
          <table className="data-table">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Сценарий</th>
                <th>
                  <span className="text-air-a">A</span>
                </th>
                <th>
                  <span className="text-air-b">B</span>
                </th>
                <th className="text-right">Выручка A</th>
                <th className="text-right">Выручка B</th>
                <th className="text-right">Продано A / B</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredMatches.map((m) => {
                const sc = scenarios[(m.round ?? 1) - 1];
                return (
                  <tr key={m.id} onClick={() => onInspectMatch(m.id)} className="cursor-pointer hover:!bg-slate-100 group">
                    <td className="max-w-[240px] truncate text-slate-600">{sc?.name}</td>
                    <td className={m.winner === 'A' ? 'font-semibold text-slate-950' : 'text-slate-700'}>
                      {STRATEGY_MAP[m.strategyA].name}
                    </td>
                    <td className={m.winner === 'B' ? 'font-semibold text-slate-950' : 'text-slate-700'}>
                      {STRATEGY_MAP[m.strategyB].name}
                    </td>
                    <td className={`text-right font-mono tabular-nums ${m.winner === 'A' ? 'text-air-a font-semibold' : ''}`}>
                      {money(m.revenueA)}
                      {m.mc && <span className="text-[10px] text-slate-400"> ±{money(m.mc.seA)}</span>}
                    </td>
                    <td className={`text-right font-mono tabular-nums ${m.winner === 'B' ? 'text-air-b font-semibold' : ''}`}>
                      {money(m.revenueB)}
                      {m.mc && <span className="text-[10px] text-slate-400"> ±{money(m.mc.seB)}</span>}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-600">
                      {m.soldA}/{sc?.capacityA} · {m.soldB}/{sc?.capacityB}
                    </td>
                    <td className="text-right text-slate-400 group-hover:text-slate-950">→</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Очные встречи */}
      {order.length >= 3 && (
        <section className="panel">
          <SectionHead
            title="Очные встречи"
            note={`средняя выручка строки против столбца${scenarioFilter === 'all' ? ' по всем сценариям' : ` в «${scenarios[scenarioFilter].name}»`}`}
          />
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th />
                  {order.map((id) => (
                    <th key={id} className="text-right">
                      {STRATEGY_MAP[id].shortName}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {order.map((row) => {
                  const pool =
                    scenarioFilter === 'all'
                      ? result.matches
                      : result.matches.filter((m) => (m.round ?? 1) === scenarioFilter + 1);
                  return (
                    <tr key={row}>
                      <td className="font-medium whitespace-nowrap">{STRATEGY_MAP[row].name}</td>
                      {order.map((col) => {
                        if (row === col) {
                          return (
                            <td key={col} className="text-right text-slate-300">
                              —
                            </td>
                          );
                        }
                        const h = headToHead(pool, row, col);
                        if (!h) {
                          return (
                            <td key={col} className="text-right text-slate-300">
                              —
                            </td>
                          );
                        }
                        const won = h.x > h.y + 1e-6;
                        const lost = h.x < h.y - 1e-6;
                        const first = pool.find(
                          (m) => (m.strategyA === row && m.strategyB === col) || (m.strategyA === col && m.strategyB === row)
                        );
                        return (
                          <td key={col} className="p-0">
                            <button
                              type="button"
                              onClick={() => first && onInspectMatch(first.id)}
                              className={`w-full px-2.5 py-1.5 text-right font-mono tabular-nums cursor-pointer ${
                                won ? 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100' : lost ? 'text-slate-500 hover:bg-rose-50' : 'hover:bg-slate-100'
                              }`}
                            >
                              {money(h.x)}
                              <span className="ml-1 text-[10px]">{won ? '▲' : lost ? '▼' : '='}</span>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Лог */}
      <section className="panel">
        <SectionHead title="Как шёл прогон" note="тот же лог печатает npm run suite" />
        <RunLog entries={result.log ?? []} className="!border-0" />
      </section>
    </div>
  );
}

function rankStatus(s: 'pass' | 'fail' | 'skip') {
  return s === 'fail' ? 0 : s === 'pass' ? 1 : 2;
}

function SectionHead({ title, note, inline }: { title: string; note?: React.ReactNode; inline?: boolean }) {
  const inner = (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <h2 className="text-base text-slate-950">{title}</h2>
      {note && <span className="panel-note">{note}</span>}
    </div>
  );
  return inline ? inner : <div className="panel-head">{inner}</div>;
}

export function RunLog({ entries, className = '' }: { entries: RunLogEntry[]; className?: string }) {
  if (!entries.length) return <p className={`text-xs text-slate-500 ${className}`}>Лог пуст.</p>;
  return (
    <div className={`bg-white border border-slate-300 px-4 py-3 font-mono text-[12px] leading-[1.7] overflow-x-auto ${className}`}>
      {entries.map((e, i) => (
        <div
          key={i}
          className={`whitespace-pre ${
            e.level === 'fail' ? 'text-rose-700' : e.level === 'ok' ? 'text-emerald-700' : e.level === 'warn' ? 'text-slate-500' : 'text-slate-800'
          }`}
        >
          <span className="text-slate-400">{e.t.toFixed(2).padStart(6)}s </span>
          {e.text.match(/^\s*/)?.[0]}
          {e.level === 'fail' ? '✗ ' : e.level === 'ok' ? '✓ ' : ''}
          {e.text.trimStart()}
        </div>
      ))}
    </div>
  );
}
