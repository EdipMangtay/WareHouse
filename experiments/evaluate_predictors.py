"""Evaluate PhysicalPredictor vs. HistoricalPredictor on separate calibration scenarios.

Uses calibration scenarios under experiments/calibration/ and disjoint calibration seeds
(default 9001..9010) so final benchmark scenarios and seeds remain untouched.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "packages") not in sys.path:
    sys.path.insert(0, str(ROOT / "packages"))

from warehouse_core.prediction import PREDICTORS
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.scenario import load_scenario


def evaluate_calibration(
    calibration_dir: Path = ROOT / "experiments/calibration",
    *,
    policy: str = "order_aware",
    first_seed: int = 9001,
    seed_count: int = 10,
    budget: int = 12,
) -> list[dict]:
    files = sorted(calibration_dir.glob("*.json"))
    results: list[dict] = []
    seeds = list(range(first_seed, first_seed + seed_count))

    for file in files:
        by_predictor: dict[str, list[dict]] = {name: [] for name in PREDICTORS}
        for seed in seeds:
            scenario = load_scenario(file, seed)
            for pred_name in PREDICTORS:
                engine = Simulation(
                    scenario,
                    policy=policy,
                    algorithm_seed=7,
                    search_budget=budget,
                    predictor=pred_name,
                )
                metrics = engine.run()
                pick_err = metrics["prediction_errors"]["by_stage"].get("pick", {})
                prep_err = metrics["prediction_errors"]["by_stage"].get("preparation", {})
                by_predictor[pred_name].append(
                    dict(
                        seed=seed,
                        completed_orders=metrics["completed_orders"],
                        open_orders=metrics["open_orders"],
                        mean_completion_s=metrics["mean_completion_s"],
                        reservation_revisions=metrics["reservation_revisions"],
                        reservation_misses=metrics["reservation_misses"],
                        pick_count=pick_err.get("count", 0),
                        pick_mae_s=pick_err.get("mae_s"),
                        pick_rmse_s=pick_err.get("rmse_s"),
                        pick_bias_s=pick_err.get("bias_s"),
                        pick_max_abs_error_s=pick_err.get("max_abs_error_s"),
                        preparation_mae_s=prep_err.get("mae_s"),
                        preparation_rmse_s=prep_err.get("rmse_s"),
                    )
                )

        def avg(rows: list[dict], key: str) -> float | None:
            vals = [r[key] for r in rows if r[key] is not None]
            return (sum(vals) / len(vals)) if vals else None

        phys = by_predictor["physical"]
        hist = by_predictor["historical"]
        paired_mae_delta = [
            h["pick_mae_s"] - p["pick_mae_s"]
            for p, h in zip(phys, hist)
            if p["pick_mae_s"] is not None and h["pick_mae_s"] is not None
        ]
        paired_rmse_delta = [
            h["pick_rmse_s"] - p["pick_rmse_s"]
            for p, h in zip(phys, hist)
            if p["pick_rmse_s"] is not None and h["pick_rmse_s"] is not None
        ]
        paired_flow_delta = [
            h["mean_completion_s"] - p["mean_completion_s"]
            for p, h in zip(phys, hist)
            if p["open_orders"] == 0 and h["open_orders"] == 0
        ]
        results.append(
            dict(
                scenario=file.stem,
                policy=policy,
                calibration_seeds=seeds,
                physical=dict(
                    mean_pick_mae_s=avg(phys, "pick_mae_s"),
                    mean_pick_rmse_s=avg(phys, "pick_rmse_s"),
                    mean_pick_bias_s=avg(phys, "pick_bias_s"),
                    mean_preparation_mae_s=avg(phys, "preparation_mae_s"),
                    mean_preparation_rmse_s=avg(phys, "preparation_rmse_s"),
                    mean_completion_s=avg(phys, "mean_completion_s"),
                    mean_reservation_revisions=avg(phys, "reservation_revisions"),
                    mean_reservation_misses=avg(phys, "reservation_misses"),
                ),
                historical=dict(
                    mean_pick_mae_s=avg(hist, "pick_mae_s"),
                    mean_pick_rmse_s=avg(hist, "pick_rmse_s"),
                    mean_pick_bias_s=avg(hist, "pick_bias_s"),
                    mean_preparation_mae_s=avg(hist, "preparation_mae_s"),
                    mean_preparation_rmse_s=avg(hist, "preparation_rmse_s"),
                    mean_completion_s=avg(hist, "mean_completion_s"),
                    mean_reservation_revisions=avg(hist, "reservation_revisions"),
                    mean_reservation_misses=avg(hist, "reservation_misses"),
                ),
                delta_historical_minus_physical=dict(
                    pick_mae_s=(sum(paired_mae_delta) / len(paired_mae_delta)) if paired_mae_delta else None,
                    pick_rmse_s=(sum(paired_rmse_delta) / len(paired_rmse_delta)) if paired_rmse_delta else None,
                    mean_completion_s=(sum(paired_flow_delta) / len(paired_flow_delta)) if paired_flow_delta else None,
                ),
            )
        )
    return results


def main(argv: list[str] | None = None):
    parser = argparse.ArgumentParser(description="Evaluate Physical vs. Historical predictors on calibration scenarios")
    parser.add_argument("--policy", default="order_aware")
    parser.add_argument("--first-seed", type=int, default=9001)
    parser.add_argument("--seeds", type=int, default=10)
    args = parser.parse_args(argv)
    print(json.dumps(evaluate_calibration(policy=args.policy, first_seed=args.first_seed, seed_count=args.seeds), indent=2))


if __name__ == "__main__":
    main()
