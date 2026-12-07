"""Графики к задаче #15: чувствительность стратегии к ошибке в λ.

Рисует в docs/img/sensitivity/:
1. revenue_vs_lambda.png — выручка A и B в зависимости от настоящего λ: верное ДП,
   стратегия при плановом λ (точно) и Монте-Карло с 95% интервалами.
2. loss_vs_lambda.png    — изменение выручки в %: обе компании ошиблись / ошиблась только A.
3. dynamics.png          — средние цены и остаток мест по периодам при λ×0.92 и λ×1.08.
4. mc_check.png          — проверка: насколько Монте-Карло отклоняется от точного расчёта
   (в стандартных ошибках) во всех прогонах.

Запуск из корня репозитория (около 2 минут):
    python experiments/plot_demand_sensitivity.py
    python experiments/plot_demand_sensitivity.py --mc 2000 --seed 42
"""
from __future__ import annotations

import argparse
import pathlib
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "src"))
sys.path.insert(0, str(HERE))

from demand_sensitivity import evaluate, scale_demand  # noqa: E402
from pricing import load_scenario, solve  # noqa: E402
from pricing.scenario import EXACT, Scenario  # noqa: E402
from pricing.simulate import _means  # noqa: E402

BLUE, ORANGE = "#257de0", "#f47230"       # A, B
INK, INK2, GRID = "#191919", "#666666", "#e6e6e6"
GRID_M = np.round(np.arange(0.85, 1.1501, 0.025), 3)
TASK_M = (0.92, 0.95, 1.05, 1.08)


def style(ax):
    ax.grid(True, color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    for s in ("left", "bottom"):
        ax.spines[s].set_color(INK2)
    ax.tick_params(colors=INK2, labelsize=9)


def simulate(sc: Scenario, pol_a, pol_b, n: int, seed: int):
    """Векторизованный розыгрыш n партий: A ходит по pol_a, B — по pol_b.
    Возвращает выручки (n,) и по периодам: цены (N, n) и места в начале периода (N, n)."""
    rng = np.random.default_rng(seed)
    N = sc.n_periods
    ca = np.full(n, sc.capacity_a)
    cb = np.full(n, sc.capacity_b)
    la = np.full(n, sc.start_price)
    lb = np.full(n, sc.start_price)
    rev_a, rev_b = np.zeros(n), np.zeros(n)
    price_a, price_b = np.zeros((N, n)), np.zeros((N, n))
    seats_a, seats_b = np.zeros((N, n)), np.zeros((N, n))
    for k in range(N):
        if k >= 1:
            if sc.mover(k) == "A":
                new = pol_a[k, ca, cb, lb]
                la = np.where(new >= 0, new, la)
            else:
                new = pol_b[k, ca, cb, la]
                lb = np.where(new >= 0, new, lb)
        price_a[k], price_b[k] = sc.prices[la], sc.prices[lb]
        seats_a[k], seats_b[k] = ca, cb
        da, db = _means(sc, k, la, lb, ca, cb)
        if sc.mode != EXACT:
            da, db = rng.poisson(da), rng.poisson(db)
        sa, sb = np.minimum(da, ca).astype(np.int64), np.minimum(db, cb).astype(np.int64)
        rev_a += sc.prices[la] * sa
        rev_b += sc.prices[lb] * sb
        ca, cb = ca - sa, cb - sb
    return dict(rev_a=rev_a, rev_b=rev_b, price_a=price_a, price_b=price_b,
                seats_a=seats_a, seats_b=seats_b)


def mean_se(x):
    return float(x.mean()), float(x.std(ddof=1) / np.sqrt(len(x)))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("scenario", nargs="?", default=str(HERE / "base_poisson.json"))
    ap.add_argument("--mc", type=int, default=2000)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--out", default=str(HERE.parent / "docs/img/sensitivity"))
    args = ap.parse_args(argv)
    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update({"font.family": "DejaVu Sans", "text.color": INK, "axes.labelcolor": INK})

    base = load_scenario(args.scenario)
    plan = solve(base)
    grid = sorted(set(GRID_M.tolist()) | set(TASK_M))

    rows, sims = [], {}
    for m in grid:
        sc = base if m == 1.0 else scale_demand(base, m)
        true = plan if m == 1.0 else solve(sc)
        ok = true.revenue()
        both = evaluate(sc, plan.policy, plan.policy)
        only_a = evaluate(sc, plan.policy, true.policy)
        s_both = simulate(sc, plan.policy, plan.policy, args.mc, args.seed)
        s_ok = simulate(sc, true.policy, true.policy, args.mc, args.seed)
        s_one = simulate(sc, plan.policy, true.policy, args.mc, args.seed)
        if m in (0.92, 1.08):
            sims[m] = (s_both, s_ok)
        rows.append(dict(m=m, ok=ok, both=both, only_a=only_a,
                         mc=dict(both=s_both, ok=s_ok, only_a=s_one)))
        print(f"λ×{m:.3f}: готово", flush=True)

    M = np.array([r["m"] for r in rows])

    # ---------- 1. выручка vs λ
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.3), sharex=True)
    for ax, (pl, col, idx) in zip(axes, (("A", BLUE, 0), ("B", ORANGE, 1))):
        ok = np.array([r["ok"][idx] for r in rows]) / 1e3
        both = np.array([r["both"][idx] for r in rows]) / 1e3
        mc = np.array([mean_se(r["mc"]["both"][f"rev_{pl.lower()}"]) for r in rows]) / 1e3
        ax.plot(M, ok, color=col, lw=2, label="ДП при верном λ (точно)")
        ax.plot(M, both, color=col, lw=2, ls="--", label="стратегия при плановом λ (точно)")
        ax.errorbar(M, mc[:, 0], yerr=1.96 * mc[:, 1], fmt="o", ms=5, color=col, mfc="white",
                    mew=1.5, elinewidth=1, capsize=3,
                    label=f"стратегия при плановом λ, Монте-Карло {args.mc} партий ±95%")
        ax.axvline(1.0, color=INK2, lw=0.8, ls=":")
        style(ax)
        ax.set_title(f"Компания {pl}", fontsize=11, loc="left")
        ax.set_xlabel("настоящий λ / плановый λ")
        ax.set_ylabel("ожидаемая выручка, тыс. ₽")
    axes[0].legend(fontsize=8, frameon=False, loc="upper left")
    fig.suptitle("Выручка, когда на деле приходит λ×m покупателей", fontsize=12, x=0.01, ha="left")
    fig.tight_layout()
    fig.savefig(out / "revenue_vs_lambda.png", dpi=150)
    plt.close(fig)

    # ---------- 2. изменение в %
    def pct(key, idx):
        return np.array([100 * (r[key][idx] - r["ok"][idx]) / r["ok"][idx] for r in rows])

    fig, axes = plt.subplots(1, 2, figsize=(11, 4.3), sharey=True)
    for ax, key, title in ((axes[0], "both", "Обе компании ошиблись одинаково"),
                           (axes[1], "only_a", "Ошиблась только A, B знает верный λ")):
        for pl, col, idx in (("A", BLUE, 0), ("B", ORANGE, 1)):
            y = pct(key, idx)
            ax.plot(M, y, color=col, lw=2, marker="o", ms=4, label=f"компания {pl}")
        ax.axhline(0, color=INK2, lw=1)
        ax.axvline(1.0, color=INK2, lw=0.8, ls=":")
        for m in TASK_M:
            ax.axvline(m, color=GRID, lw=6, zorder=0)
        style(ax)
        ax.set_title(title, fontsize=11, loc="left")
        ax.set_xlabel("настоящий λ / плановый λ")
    axes[0].set_ylabel("изменение выручки vs ДП при верном λ, %")
    axes[0].legend(fontsize=9, frameon=False)
    axes[1].text(0.99, 0.02, "серые полосы — множители из задачи (0.92, 0.95, 1.05, 1.08)",
                 transform=axes[1].transAxes, ha="right", fontsize=8, color=INK2)
    fig.suptitle("Сколько стоит ошибка в λ (точный расчёт). Ниже нуля — потеря",
                 fontsize=12, x=0.01, ha="left")
    fig.tight_layout()
    fig.savefig(out / "loss_vs_lambda.png", dpi=150)
    plt.close(fig)

    # ---------- 3. динамика цен и мест
    fig, axes = plt.subplots(2, 2, figsize=(11, 7), sharex=True)
    t = np.arange(base.n_periods)
    for j, m in enumerate((0.92, 1.08)):
        s_both, s_ok = sims[m]
        for key, row, ylab, scale in (("price_a", 0, "средняя цена A, тыс. ₽", 1e3),
                                      ("seats_a", 1, "среднее число свободных мест A", 1)):
            ax = axes[row, j]
            ax.plot(t, s_ok[key].mean(axis=1) / scale, color=BLUE, lw=2, label="ДП при верном λ")
            ax.plot(t, s_both[key].mean(axis=1) / scale, color=BLUE, lw=2, ls="--",
                    label="стратегия при плановом λ")
            style(ax)
            ax.set_xticks(range(0, base.n_periods, 2))
            if j == 0:
                ax.set_ylabel(ylab)
            if row == 0:
                more = "больше" if m > 1 else "меньше"
                ax.set_title(f"λ×{m:.2f}: покупателей на {abs(m - 1) * 100:.0f}% {more}, чем думали",
                             fontsize=11, loc="left")
            else:
                ax.set_xlabel("период (0 — начало продаж, 19 — перед вылетом)")
    axes[0, 0].legend(fontsize=9, frameon=False)
    fig.suptitle(f"Компания A по периодам: среднее по {args.mc} партиям (обе компании играют одну стратегию)",
                 fontsize=12, x=0.01, ha="left")
    fig.tight_layout()
    fig.savefig(out / "dynamics.png", dpi=150)
    plt.close(fig)

    # ---------- 4. проверка Монте-Карло против точного расчёта
    fig, ax = plt.subplots(figsize=(11, 4))
    cases = (("ok", "ok", "ДП при верном λ"), ("both", "both", "обе ошиблись"),
             ("only_a", "only_a", "ошиблась только A"))
    markers = ("o", "s", "^")
    zs = []
    for (key, mkey, lab), mk in zip(cases, markers):
        for pl, col, idx, dx in (("A", BLUE, 0, -0.004), ("B", ORANGE, 1, 0.004)):
            z = []
            for r in rows:
                mu, se = mean_se(r["mc"][mkey][f"rev_{pl.lower()}"])
                z.append((mu - r[key][idx]) / se)
            zs += z
            ax.scatter(M + dx, z, marker=mk, s=28, color=col, alpha=0.85,
                       label=f"{lab}, {pl}")
    ax.axhspan(-1.96, 1.96, color=GRID, alpha=0.6, zorder=0)
    ax.axhline(0, color=INK2, lw=1)
    style(ax)
    zs = np.array(zs)
    inside = np.mean(np.abs(zs) <= 1.96) * 100
    ax.set_xlabel("настоящий λ / плановый λ")
    ax.set_ylabel("(Монте-Карло − точно) / ст. ошибка")
    ax.set_title(f"Проверка: Монте-Карло ({args.mc} партий) против точного расчёта. "
                 f"В серой полосе ±1.96 — {inside:.0f}% точек (ожидаем ≈95%)",
                 fontsize=11, loc="left")
    ax.legend(fontsize=8, frameon=False, ncol=3, loc="upper left", bbox_to_anchor=(0, -0.18))
    fig.tight_layout()
    fig.savefig(out / "mc_check.png", dpi=150)
    plt.close(fig)

    print(f"\nГрафики сохранены в {out}. Точек в ±1.96 SE: {inside:.0f}% из {len(zs)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
