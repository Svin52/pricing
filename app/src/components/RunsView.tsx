import { useRef } from 'react';
import { FolderOpen, RotateCw, Trash2, Upload } from 'lucide-react';
import { STRATEGY_MAP } from '../engine/baselines';
import { TournamentResult } from '../engine/types';
import { formatMoney, formatRunDate } from '../utils/export';

export interface FileRun {
  name: string;
  load: () => Promise<TournamentResult>;
}

interface RunsViewProps {
  history: TournamentResult[];
  fileRuns: FileRun[];
  currentId: string | null;
  onOpen: (run: TournamentResult) => void;
  onOpenFile: (run: FileRun) => void;
  onRepeat: (run: TournamentResult) => void;
  onDelete: (id: string) => void;
  onImport: (file: File) => void;
  importError: string | null;
}

export function RunsView({
  history,
  fileRuns,
  currentId,
  onOpen,
  onOpenFile,
  onRepeat,
  onDelete,
  onImport,
  importError,
}: RunsViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="px-8 py-7 max-w-[1280px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-3 border-b border-ink">
        <div>
          <h1 className="text-2xl text-slate-950">Прогоны</h1>
          <p className="text-xs text-slate-500 mt-1">
            Каждый запуск в браузере сохраняется сюда сам (последние 15). Прогоны из{' '}
            <span className="font-mono">npm run suite</span> лежат в <span className="font-mono">app/runs/</span>.
          </p>
        </div>
        <div>
          <input
            ref={inputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImport(f);
              e.target.value = '';
            }}
          />
          <button type="button" className="btn" onClick={() => inputRef.current?.click()}>
            <Upload className="w-3.5 h-3.5" />
            Открыть JSON прогона
          </button>
          {importError && <p className="text-[11px] text-rose-700 mt-1">{importError}</p>}
        </div>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>В браузере</h2>
        </div>
        {history.length === 0 ? (
          <p className="panel-body text-sm text-slate-500">Пока ни одного прогона.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Когда</th>
                <th>Сценарии</th>
                <th>Стратегии</th>
                <th>Лидер</th>
                <th className="text-center">Проверки</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {history.map((run) => (
                <RunRow
                  key={run.id}
                  run={run}
                  isCurrent={run.id === currentId}
                  onOpen={() => onOpen(run)}
                  onRepeat={() => onRepeat(run)}
                  onDelete={() => onDelete(run.id)}
                />
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Из командной строки (app/runs)</h2>
        </div>
        {fileRuns.length === 0 ? (
          <p className="panel-body text-sm text-slate-500">
            Файлов нет. Запустите <span className="font-mono">npm run suite</span> в папке{' '}
            <span className="font-mono">app</span> и обновите страницу.
          </p>
        ) : (
          <ul>
            {fileRuns.map((f) => (
              <li key={f.name} className="border-b border-slate-200 last:border-b-0">
                <button
                  type="button"
                  onClick={() => onOpenFile(f)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-left font-mono text-xs hover:bg-slate-100 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-slate-500" />
                  runs/{f.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function RunRow({
  run,
  isCurrent,
  onOpen,
  onRepeat,
  onDelete,
}: {
  run: TournamentResult;
  isCurrent: boolean;
  onOpen: () => void;
  onRepeat: () => void;
  onDelete: () => void;
}) {
  const leader = run.standings[0];
  const failed = run.checks?.filter((c) => c.status === 'fail').length ?? 0;
  const passed = run.checks?.filter((c) => c.status === 'pass').length ?? 0;
  const names = run.roundScenarios.map((s) => s.name);
  return (
    <tr className={`cursor-pointer ${isCurrent ? '!bg-amber-50' : 'hover:!bg-slate-100'}`} onClick={onOpen}>
      <td className="font-mono whitespace-nowrap">
        {formatRunDate(run.createdAt)}
        {isCurrent && <span className="tag ml-2 text-slate-500">открыт</span>}
      </td>
      <td className="max-w-[340px]">
        <div className="truncate" title={names.join('\n')}>
          {names.length === 1 ? names[0] : `${names.length}: ${names.slice(0, 2).join(', ')}${names.length > 2 ? '…' : ''}`}
        </div>
      </td>
      <td className="text-slate-600">{run.strategies.map((id) => STRATEGY_MAP[id]?.shortName ?? id).join(', ')}</td>
      <td className="whitespace-nowrap">
        {leader?.name} <span className="font-mono text-slate-500">{leader ? formatMoney(leader.avgRevenue) : ''}</span>
      </td>
      <td className={`text-center font-mono ${failed ? 'text-rose-700' : passed ? 'text-emerald-700' : 'text-slate-400'}`}>
        {failed || passed ? `${passed}✓ ${failed}✗` : '·'}
      </td>
      <td className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="btn !px-2" onClick={onRepeat} title="Поставить те же сценарии, стратегии и параметры">
          <RotateCw className="w-3.5 h-3.5" />
          Повторить
        </button>{' '}
        <button type="button" className="btn !px-2" onClick={onDelete} aria-label="Удалить из истории">
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </td>
    </tr>
  );
}
