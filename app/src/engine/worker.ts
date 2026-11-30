/// <reference lib="webworker" />
import { resolvePolicy, strategyOf } from './baselines';
import { buildScenarioData } from './demand';
import { playSingleGame } from './simulate';
import { getOrSolveDP, runSuite, SuiteProgress } from './suite';
import {
  RunLogEntry,
  ScenarioConfig,
  StepRecord,
  PlayerKey,
  TournamentOptions,
  TournamentResult,
} from './types';

export type WorkerRequest =
  | {
      type: 'run_suite';
      requestId: number;
      scenarios: ScenarioConfig[];
      strategies: PlayerKey[];
      options: TournamentOptions;
    }
  | {
      type: 'reroll_match';
      requestId: number;
      config: ScenarioConfig;
      strategyA: PlayerKey;
      strategyB: PlayerKey;
      seed: number;
    };

export type WorkerResponse =
  | ({ type: 'progress'; requestId: number } & SuiteProgress)
  | { type: 'log'; requestId: number; entry: RunLogEntry }
  | { type: 'suite_done'; requestId: number; result: TournamentResult }
  | { type: 'reroll_done'; requestId: number; steps: StepRecord[]; seed: number }
  | { type: 'error'; requestId: number; message: string };

const post = (msg: WorkerResponse) => self.postMessage(msg);

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'run_suite') {
      let lastProgress = 0;
      const result = runSuite(msg.scenarios, msg.strategies, msg.options, {
        onProgress: (p) => {
          // не заваливаем UI сообщениями: не чаще раза в 50 мс, но концы фаз всегда
          const now = performance.now();
          if (p.done !== p.total && now - lastProgress < 50) return;
          lastProgress = now;
          post({ type: 'progress', requestId: msg.requestId, ...p });
        },
        onLog: (entry) => post({ type: 'log', requestId: msg.requestId, entry }),
      });
      result.origin = 'app';
      post({ type: 'suite_done', requestId: msg.requestId, result });
      return;
    }

    if (msg.type === 'reroll_match') {
      const sc = buildScenarioData(msg.config);
      const sA = strategyOf(msg.strategyA);
      const sB = strategyOf(msg.strategyB);
      const needsDP = sA === 'dp_nash' || sB === 'dp_nash';
      const dpSol = needsDP ? getOrSolveDP(msg.config).sol : null;
      const steps = playSingleGame(
        resolvePolicy(sA, dpSol),
        resolvePolicy(sB, dpSol),
        sc,
        msg.seed
      );
      post({ type: 'reroll_done', requestId: msg.requestId, steps, seed: msg.seed });
    }
  } catch (err) {
    post({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
