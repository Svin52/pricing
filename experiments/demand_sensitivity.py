"""Чувствительность равновесной стратегии к ошибке в потоке покупателей λ (задача #15).

Идея: компании решили ДП при «плановом» λ, а на деле покупателей приходит λ·m
(m = 0.92, 0.95, 1.05, 1.08). Сколько выручки они теряют по сравнению с тем,
как если бы сразу решили ДП при правильном λ·m?

Для каждого множителя m считаются:
* «ошибочная» стратегия — ДП, решённое при плановом λ, сыгранное на рынке с λ·m;
* «правильная» стратегия — ДП, решённое сразу при λ·m.
Выручка оценивается двумя способами:
* точно — оценкой политики обратной индукцией (без шума);
* Монте-Карло (по умолчанию 200 партий, seed 42, как в задаче).

Дополнительно — односторонняя ошибка: ошиблась только A, а B знает правильный λ
и играет равновесие при λ·m.

Запуск из корня репозитория:
    python experiments/demand_sensitivity.py
    python experiments/demand_sensitivity.py experiments/base_poisson.json --mc 200 --seed 42
"""
from __future__ import annotations

import argparse
import dataclasses
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "src"))

from pricing import load_scenario, monte_carlo, solve  # noqa: E402
from pricing.baselines import dp_policy  # noqa: E402
from pricing.scenario import Scenario  # noqa: E402
from pricing.solver import Solution, _Period, demand_pmf  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[1]
FACTORS = (0.92, 0.95, 1.0, 1.05, 1.08)


def scale_demand(sc: Scenario, m: float) -> Scenario:
    """Тот же рынок, но покупателей приходит в m раз больше.

    В MNL спрос на компанию = λ · доля, поэтому умножение λ на m — это умножение
    всех таблиц спроса на m (для режима poisson это точно).
    """
    if sc.mode != "poisson":
        raise ValueError("сценарий должен быть со случайным спросом (mode = poisson)")
    return dataclasses.replace(
        sc,
        demand_a=sc.demand_a * m, demand_b=sc.demand_b * m,
        mono_a=sc.mono_a * m, mono_b=sc.mono_b * m,
        name=f"{sc.name} (λ×{m:g})",
    )


def evaluate(sc: Scenario, policy_a: np.ndarray, policy_b: np.ndarray) -> tuple[float, float]:
    """Точная ожидаемая выручка (A, B), если A ходит по policy_a, B — по policy_b,
    а спрос задаётся сценарием sc. Та же рекурсия, что в solve(), только без argmax."""
    K, N = sc.n_levels, sc.n_periods
    cA, cB = sc.capacity_a, sc.capacity_b
    pmf_a = demand_pmf(sc.demand_a, cA, sc.mode)
    pmf_b = demand_pmf(sc.demand_b, cB, sc.mode)
    pmf_am = demand_pmf(sc.mono_a, cA, sc.mode)
    pmf_bm = demand_pmf(sc.mono_b, cB, sc.mode)
    VA = np.zeros((N + 1, cA + 1, cB + 1, K))
    VB = np.zeros_like(VA)
    levels = np.arange(K)

    for k in range(N - 1, -1, -1):
        per = _Period(sc, k, pmf_a, pmf_b, pmf_am, pmf_bm)
        nxt_a, nxt_b = VA[k + 1], VB[k + 1]
        if k == 0:
            qa, qb = per.q_values(levels, levels, np.moveaxis(nxt_a, -1, 0), np.moveaxis(nxt_b, -1, 0))
            VA[0], VB[0] = np.moveaxis(qa, 0, -1), np.moveaxis(qb, 0, -1)
            break
        mover_a = (k % 2 == 1)
        pol = (policy_a if mover_a else policy_b)[k]          # (cA+1, cB+1, K)
        pol = np.where(pol < 0, 0, pol)                       # у ходящего нет мест: цена не важна
        acc_a = np.zeros((cA + 1, cB + 1, K))
        acc_b = np.zeros_like(acc_a)
        for i in range(K):
            ia, ib = (np.full(K, i), levels) if mover_a else (levels, np.full(K, i))
            qa, qb = per.q_values(ia, ib, nxt_a[:, :, i], nxt_b[:, :, i])   # (K=j, cA+1, cB+1)
            mask = pol == i
            acc_a += np.where(mask, np.moveaxis(qa, 0, -1), 0.0)
            acc_b += np.where(mask, np.moveaxis(qb, 0, -1), 0.0)
        VA[k], VB[k] = acc_a, acc_b

    s = sc.start_price
    return float(VA[0, cA, cB, s]), float(VB[0, cA, cB, s])


def with_scenario(sol: Solution, sc: Scenario) -> Solution:
    """Та же стратегия (policy), но разыгрывается на другом рынке."""
    return dataclasses.replace(sol, scenario=sc)


def pct(x: float, ref: float) -> str:
    return f"{100 * (x - ref) / ref:+.2f}%"


def fmt(x: float) -> str:
    return f"{x:,.0f}".replace(",", " ")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("scenario", nargs="?", default=str(ROOT / "experiments/base_poisson.json"))
    ap.add_argument("--mc", type=int, default=200, help="партий Монте-Карло")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args(argv)

    base = load_scenario(args.scenario)
    print(base.describe())
    sol_plan = solve(base)
    print(f"\nДП при плановом λ решено за {sol_plan.seconds:.1f} с")

    rows = []
    for m in FACTORS:
        true_sc = scale_demand(base, m) if m != 1.0 else base
        sol_true = solve(true_sc) if m != 1.0 else sol_plan

        # точные значения
        ra_ok, rb_ok = sol_true.revenue()
        ra_err, rb_err = evaluate(true_sc, sol_plan.policy, sol_plan.policy)
        ra_one, rb_one = evaluate(true_sc, sol_plan.policy, sol_true.policy)  # ошиблась только A

        # Монте-Карло с одинаковым seed
        mc_err = monte_carlo(with_scenario(sol_plan, true_sc), args.mc, seed=args.seed)
        mc_ok = monte_carlo(sol_true, args.mc, seed=args.seed)

        same = int((sol_plan.policy != sol_true.policy).sum())
        rows.append(dict(m=m, ra_ok=ra_ok, rb_ok=rb_ok, ra_err=ra_err, rb_err=rb_err,
                         ra_one=ra_one, rb_one=rb_one, mc_err=mc_err, mc_ok=mc_ok, diff=same))

    print("\n1) Обе компании ошиблись (играют ДП, решённое при плановом λ). Точный расчёт.")
    print("| ошибка в λ | выручка A (ошибка) | выручка B (ошибка) | A при верном λ | B при верном λ "
          "| изменение A | изменение B | изменение A+B |")
    print("|---|---|---|---|---|---|---|---|")
    for r in rows:
        tot_err, tot_ok = r["ra_err"] + r["rb_err"], r["ra_ok"] + r["rb_ok"]
        print(f"| λ×{r['m']:.2f} | {fmt(r['ra_err'])} | {fmt(r['rb_err'])} | {fmt(r['ra_ok'])} | "
              f"{fmt(r['rb_ok'])} | {pct(r['ra_err'], r['ra_ok'])} | {pct(r['rb_err'], r['rb_ok'])} | "
              f"{pct(tot_err, tot_ok)} |")

    print(f"\n2) То же Монте-Карло: {args.mc} партий, seed {args.seed} (± — стандартная ошибка).")
    print("| ошибка в λ | выручка A (ошибка) | выручка B (ошибка) | A при верном λ | B при верном λ "
          "| изменение A | изменение B |")
    print("|---|---|---|---|---|---|---|")
    for r in rows:
        e, o = r["mc_err"], r["mc_ok"]
        print(f"| λ×{r['m']:.2f} | {fmt(e.mean_a)} ± {fmt(e.se_a)} | {fmt(e.mean_b)} ± {fmt(e.se_b)} | "
              f"{fmt(o.mean_a)} ± {fmt(o.se_a)} | {fmt(o.mean_b)} ± {fmt(o.se_b)} | "
              f"{pct(e.mean_a, o.mean_a)} | {pct(e.mean_b, o.mean_b)} |")

    print("\n3) Ошиблась только A, B знает правильный λ. Точный расчёт, сравнение с равновесием при верном λ.")
    print("| ошибка в λ | выручка A | выручка B | изменение A | изменение B |")
    print("|---|---|---|---|---|")
    for r in rows:
        print(f"| λ×{r['m']:.2f} | {fmt(r['ra_one'])} | {fmt(r['rb_one'])} | "
              f"{pct(r['ra_one'], r['ra_ok'])} | {pct(r['rb_one'], r['rb_ok'])} |")

    print("\nСколько состояний (из всех узлов) стратегия при плановом λ отличается от верной:")
    total = sol_plan.policy[1:].size
    for r in rows:
        print(f"  λ×{r['m']:.2f}: {r['diff']} из {total} ({100 * r['diff'] / total:.1f}%)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
