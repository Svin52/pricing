/**
 * Прогон набора сценариев из командной строки (без браузера).
 *
 *   npm run suite                                   # все сценарии из scenarios/
 *   npm run suite -- scenarios/base_exact.json      # один файл (или папка)
 *   npm run suite -- --strategies dp_nash,undercut --mc 500 --seed 7
 *
 * Результат сохраняется в runs/<дата>.json — его видно в приложении на вкладке «Прогоны».
 * Код выхода 1, если хотя бы одна проверка из "expect" не прошла.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePlayers, STRATEGIES, STRATEGY_MAP } from '../src/engine/baselines';
import { parseScenarioJson } from '../src/engine/scenarioFile';
import { runSuite } from '../src/engine/suite';
import { ScenarioConfig, StrategyId, TournamentFormat } from '../src/engine/types';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCENARIOS_DIR = path.join(APP_DIR, 'scenarios');
const RUNS_DIR = path.join(APP_DIR, 'runs');

const HELP = `Использование: npm run suite -- [файлы или папки] [опции]

  без файлов            все *.json из app/scenarios/
  --strategies a,b,c    участники через запятую или "all" (по умолчанию все стратегии);
                        повтор = ещё одна копия: dp_nash,dp_nash,tit_for_tat
  --mc N                партий Монте-Карло на матч для пуассоновского спроса (200)
  --seed N              seed случайных партий (42)
  --swap                играть каждую пару дважды, со сменой сторон A/B
  --out файл.json       куда сохранить прогон (по умолчанию runs/<дата>.json)
  --no-save             не сохранять прогон
  --help                эта справка

Стратегии: ${STRATEGIES.map((s) => s.id).join(', ')}`;

function parseArgs(argv: string[]) {
  const opts = {
    inputs: [] as string[],
    strategies: STRATEGIES.map((s) => s.id) as StrategyId[],
    mc: 200,
    seed: 42,
    format: 'unique_pairs' as TournamentFormat,
    out: null as string | null,
    save: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`после ${a} нужно значение`);
      return v;
    };
    if (a === '--help' || a === '-h') {
      console.log(HELP);
      process.exit(0);
    } else if (a === '--strategies') {
      const v = next();
      if (v !== 'all') {
        opts.strategies = v.split(',').map((s) => s.trim()).filter(Boolean) as StrategyId[];
        // повтор стратегии = ещё один участник: dp_nash,dp_nash,tit_for_tat → DP #1, DP #2, TFT
        for (const id of opts.strategies) {
          if (!(id in STRATEGY_MAP)) throw new Error(`неизвестная стратегия "${id}"`);
        }
      }
    } else if (a === '--mc') opts.mc = Math.max(1, Number(next()));
    else if (a === '--seed') opts.seed = Number(next());
    else if (a === '--swap') opts.format = 'full_round_robin';
    else if (a === '--out') opts.out = next();
    else if (a === '--no-save') opts.save = false;
    else if (a.startsWith('--')) throw new Error(`неизвестная опция ${a}`);
    else opts.inputs.push(a);
  }
  return opts;
}

function collectFiles(inputs: string[]): string[] {
  const list = inputs.length ? inputs : [SCENARIOS_DIR];
  const files: string[] = [];
  for (const inp of list) {
    const p = path.resolve(inp);
    if (!fs.existsSync(p)) throw new Error(`нет такого файла или папки: ${inp}`);
    if (fs.statSync(p).isDirectory()) {
      files.push(
        ...fs
          .readdirSync(p)
          .filter((f) => f.endsWith('.json'))
          .sort()
          .map((f) => path.join(p, f))
      );
    } else files.push(p);
  }
  return files;
}

function loadScenario(file: string): ScenarioConfig {
  const rel = path.relative(SCENARIOS_DIR, file);
  const label = rel.startsWith('..') ? path.relative(process.cwd(), file) : rel.split(path.sep).join('/');
  return parseScenarioJson(JSON.parse(fs.readFileSync(file, 'utf-8')), label);
}

const color = process.stdout.isTTY
  ? { red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', dim: '\x1b[2m', reset: '\x1b[0m' }
  : { red: '', green: '', yellow: '', dim: '', reset: '' };

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const scenarios = collectFiles(opts.inputs).map(loadScenario);
  if (!scenarios.length) throw new Error('сценариев не найдено');

  const result = runSuite(
    scenarios,
    normalizePlayers(opts.strategies),
    { format: opts.format, mcSims: opts.mc, seed: opts.seed },
    {
      onLog: (e) => {
        const c =
          e.level === 'fail' ? color.red : e.level === 'ok' ? color.green : e.level === 'warn' ? color.yellow : '';
        const mark = e.level === 'fail' ? '✗ ' : e.level === 'ok' ? '✓ ' : '';
        const indent = e.text.match(/^\s*/)?.[0] ?? '';
        console.log(`${color.dim}${e.t.toFixed(2).padStart(6)}s${color.reset} ${c}${indent}${mark}${e.text.trimStart()}${color.reset}`);
      },
    }
  );
  result.origin = 'cli';

  console.log('\nИтоговый рейтинг (средняя выручка за матч по всем сценариям):');
  const w = Math.max(...result.standings.map((r) => r.name.length));
  for (const r of result.standings) {
    console.log(
      `  ${String(r.rank).padStart(2)}. ${r.name.padEnd(w)}  ${Math.round(r.avgRevenue)
        .toLocaleString('ru-RU')
        .padStart(10)} ₽   В/Н/П ${r.wins}/${r.draws}/${r.losses}   загрузка ${r.avgLoadFactor.toFixed(0)}%`
    );
  }

  if (opts.save) {
    const stamp = result.createdAt.replace(/[:]/g, '-').replace(/\..+$/, '');
    const out = opts.out ? path.resolve(opts.out) : path.join(RUNS_DIR, `${stamp}.json`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(result));
    console.log(`\nПрогон сохранён: ${path.relative(process.cwd(), out)} (откройте в приложении → «Прогоны»)`);
  }

  const failed = result.checks.filter((c) => c.status === 'fail');
  if (failed.length) {
    console.log(`\n${color.red}Не прошло проверок: ${failed.length}${color.reset}`);
    for (const c of failed) console.log(`  ${c.scenarioName}: ${c.label} — ${c.detail}`);
    process.exit(1);
  }
}

try {
  main();
} catch (err) {
  console.error(`Ошибка: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
