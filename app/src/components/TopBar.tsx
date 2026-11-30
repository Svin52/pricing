import { Loader2, Play } from 'lucide-react';

export type WorkspaceTab = 'scenario' | 'results' | 'match' | 'runs';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onRun: () => void;
  isRunning: boolean;
  canRun: boolean;
  runSummary: string;
  checksBadge: { failed: number; passed: number } | null;
  runsCount: number;
}

export function TopBar({
  activeTab,
  onSelectTab,
  onRun,
  isRunning,
  canRun,
  runSummary,
  checksBadge,
  runsCount,
}: TopBarProps) {
  const navItems: Array<{ id: WorkspaceTab; label: string; extra?: React.ReactNode }> = [
    { id: 'scenario', label: 'Данные сценария' },
    {
      id: 'results',
      label: 'Результаты',
      extra: checksBadge && (checksBadge.failed > 0 || checksBadge.passed > 0) && (
        <span className={`tag ${checksBadge.failed ? 'text-rose-700' : 'text-emerald-700'}`}>
          {checksBadge.failed ? `✗ ${checksBadge.failed}` : `✓ ${checksBadge.passed}`}
        </span>
      ),
    },
    { id: 'match', label: 'Матч' },
    {
      id: 'runs',
      label: 'Прогоны',
      extra: runsCount > 0 && <span className="text-slate-400 font-mono text-xs">{runsCount}</span>,
    },
  ];

  return (
    <header className="h-14 bg-paper border-b border-ink px-6 flex items-stretch justify-between gap-8 shrink-0">
      <div className="flex items-baseline gap-3 self-center shrink-0">
        <span className="text-xl font-semibold text-slate-950" style={{ fontFamily: 'var(--font-display)' }}>
          AeroNash
        </span>
        <span className="label-caps hidden lg:inline">дуополия · обратная индукция</span>
      </div>

      <nav aria-label="Разделы" className="flex items-stretch gap-6">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex items-center gap-2 text-sm whitespace-nowrap cursor-pointer ${
                active ? 'text-slate-950 font-medium' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {item.label}
              {item.extra}
              {active && <span className="absolute -bottom-px left-0 right-0 h-[3px] bg-ink" />}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center gap-3 shrink-0">
        <span className="text-xs font-mono text-slate-500 hidden xl:inline">{runSummary}</span>
        <button type="button" onClick={onRun} disabled={!canRun || isRunning} className="btn btn-primary !px-4 !py-2 !text-sm">
          {isRunning ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Считаю…
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              Запустить
            </>
          )}
        </button>
      </div>
    </header>
  );
}
