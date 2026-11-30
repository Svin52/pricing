import { STRATEGY_MAP } from '../engine/baselines';
import { MatchResult, TournamentResult } from '../engine/types';

export { parseScenarioJson, scenarioToJson } from '../engine/scenarioFile';

export function formatMoney(val: number): string {
  return Math.round(val).toLocaleString('ru-RU') + ' ₽';
}

export function formatRunDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatNumber(val: number, decimals = 0): string {
  return val.toLocaleString('ru-RU', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeCSV(val: string | number): string {
  const s = String(val);
  if (s.includes(';') || s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function downloadCSV(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  // UTF-8 BOM + semicolon delimiter ensures Russian text & numbers open cleanly in Excel
  const lines = [headers.map(escapeCSV).join(';'), ...rows.map((r) => r.map(escapeCSV).join(';'))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function downloadText(filename: string, text: string) {
  triggerDownload(new Blob([text], { type: 'application/json;charset=utf-8;' }), filename);
}

export function downloadJSON(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function exportStandingsCSV(result: TournamentResult) {
  const headers = [
    'Место',
    'Стратегия',
    'Матчей',
    'Побед',
    'Ничьих',
    'Поражений',
    'Средняя выручка (₽)',
    'Суммарная выручка (₽)',
    'Средний остаток мест',
    'Загрузка (%)',
    'Средняя цена билета (₽)',
  ];
  const rows = result.standings.map((r) => [
    r.rank,
    r.name,
    r.games,
    r.wins,
    r.draws,
    r.losses,
    r.avgRevenue.toFixed(2),
    r.totalRevenue.toFixed(2),
    r.avgLeftover.toFixed(2),
    r.avgLoadFactor.toFixed(1),
    r.avgSoldPrice.toFixed(2),
  ]);
  downloadCSV(`aeronash_standings_${result.id}.csv`, headers, rows);
}

export function exportAllMovesCSV(result: TournamentResult) {
  const headers = [
    'Матч',
    'Игрок A',
    'Игрок B',
    'Период',
    'Ход',
    'Уровень A',
    'Цена A (₽)',
    'Уровень B',
    'Цена B (₽)',
    'Места A',
    'Места B',
    'Спрос A',
    'Спрос B',
    'Продано A',
    'Продано B',
    'Выручка шаг A (₽)',
    'Выручка шаг B (₽)',
    'Накопл. прибыль A (₽)',
    'Накопл. прибыль B (₽)',
  ];
  const rows: Array<Array<string | number>> = [];
  result.matches.forEach((m, idx) => {
    const nameA = STRATEGY_MAP[m.strategyA].name;
    const nameB = STRATEGY_MAP[m.strategyB].name;
    const sc = result.roundScenarios[(m.round ?? 1) - 1];
    const label = `Матч ${idx + 1} [${sc?.name ?? ''}]: ${nameA} vs ${nameB}`;
    for (const s of m.steps) {
      rows.push([
        label,
        nameA,
        nameB,
        s.period,
        s.mover,
        s.levelA + 1,
        Math.round(s.priceA),
        s.levelB + 1,
        Math.round(s.priceB),
        s.seatsA,
        s.seatsB,
        Number.isInteger(s.demandA) ? s.demandA : s.demandA.toFixed(2),
        Number.isInteger(s.demandB) ? s.demandB : s.demandB.toFixed(2),
        s.soldA,
        s.soldB,
        Math.round(s.revenueA),
        Math.round(s.revenueB),
        Math.round(s.cumRevenueA),
        Math.round(s.cumRevenueB),
      ]);
    }
  });
  downloadCSV(`aeronash_moves_${result.id}.csv`, headers, rows);
}

export function exportMatchCSV(match: MatchResult, scenarioName: string) {
  const nameA = STRATEGY_MAP[match.strategyA].name;
  const nameB = STRATEGY_MAP[match.strategyB].name;
  const headers = [
    'Период',
    'Ход',
    `Уровень A (${nameA})`,
    `Цена A (₽)`,
    `Уровень B (${nameB})`,
    `Цена B (₽)`,
    'Места A',
    'Места B',
    'Спрос A',
    'Спрос B',
    'Продано A',
    'Продано B',
    'Выручка A (₽)',
    'Выручка B (₽)',
    'Накопл. A (₽)',
    'Накопл. B (₽)',
  ];
  const rows = match.steps.map((s) => [
    s.period,
    s.mover,
    s.levelA + 1,
    Math.round(s.priceA),
    s.levelB + 1,
    Math.round(s.priceB),
    s.seatsA,
    s.seatsB,
    Number.isInteger(s.demandA) ? s.demandA : s.demandA.toFixed(2),
    Number.isInteger(s.demandB) ? s.demandB : s.demandB.toFixed(2),
    s.soldA,
    s.soldB,
    Math.round(s.revenueA),
    Math.round(s.revenueB),
    Math.round(s.cumRevenueA),
    Math.round(s.cumRevenueB),
  ]);
  downloadCSV(
    `match_${slugify(nameA)}_vs_${slugify(nameB)}_${slugify(scenarioName)}.csv`,
    headers,
    rows
  );
}

export function formatTournamentTextReport(result: TournamentResult): string {
  const lines: string[] = [
    `AeroNash — прогон ${formatRunDate(result.createdAt)}`,
    `Сценарии (${result.roundScenarios.length}):`,
    ...result.roundScenarios.map(
      (sc, i) =>
        `  ${i + 1}. ${sc.name} — ${sc.mode === 'exact' ? 'точный спрос' : 'пуассон'}, цены ${sc.priceMin}–${sc.priceMax} ₽ (${sc.nLevels} ур.), места ${sc.capacityA}/${sc.capacityB}, ${sc.nPeriods} пер.`
    ),
    '',
    'Сводный рейтинг (средняя выручка за матч):',
  ];
  for (const r of result.standings) {
    lines.push(
      `  ${String(r.rank).padStart(2)}. ${r.name.padEnd(18)} ${Math.round(r.avgRevenue).toLocaleString('ru-RU').padStart(10)} ₽   В/Н/П ${r.wins}/${r.draws}/${r.losses}`
    );
  }
  if (result.checks.length) {
    lines.push('', 'Проверки:');
    for (const c of result.checks) {
      lines.push(`  ${c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '–'} ${c.scenarioName}: ${c.label} — ${c.detail}`);
    }
  }
  return lines.join('\n');
}

export function slugify(str: string): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-z0-9а-яё]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'report'
  );
}
