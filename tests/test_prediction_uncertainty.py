from __future__ import annotations
from copy import deepcopy
import math
from pathlib import Path
import pytest

from experiments.evaluate_predictors import evaluate_calibration
from warehouse_core.domain.config import Config
from warehouse_core.optimization import CandidateEvaluator
from warehouse_core.policies import POLICIES, fifo
from warehouse_core.prediction import (
    HistoricalPredictor,
    PREDICTORS,
    PhysicalPredictor,
    create_predictor,
    quantize,
    summarize_errors,
)
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario

ROOT = Path(__file__).resolve().parents[1]


# ---------------------------------------------------------------------------
# 1. Physical Duration Model Validation Across All Operational Stages
# ---------------------------------------------------------------------------


def test_physical_predictor_exact_stage_formulas_and_zero_error_when_deterministic():
    cfg = Config()
    pred = PhysicalPredictor()
    assert pred.name == "physical"

    # Travel, pick, carry, drop, full preparation, conveyor, packing formulas.
    assert pred.travel_to_pick_seconds("Z1", 0.0, cfg) == pytest.approx(6.0 / 1.5)
    assert pred.travel_to_pick_seconds("Z1", 3.0, cfg) == pytest.approx(3.0 / 1.5)
    assert pred.pick_seconds("Z1", cfg) == pytest.approx(3.0)
    assert pred.carry_seconds("Z1", cfg) == pytest.approx(6.0 / 1.5)
    assert pred.drop_seconds("Z1", cfg) == pytest.approx(1.0)
    # 0.5 (assign) + 4.0 (travel) + 3.0 (pick) + 4.0 (carry) + 1.0 (drop) = 12.5 s
    assert pred.preparation_seconds("Z1", 0.0, cfg) == pytest.approx(12.5)
    # Conveyor: Z1 (48 - 0)/1 = 48.0 s; Z4 (48 - 36)/1 = 12.0 s
    assert pred.conveyor_seconds("Z1", cfg) == pytest.approx(48.0)
    assert pred.conveyor_seconds("Z4", cfg) == pytest.approx(12.0)
    # Packing: 8.0 + 2 * 1.0 = 10.0 s
    assert pred.packing_seconds(2, cfg) == pytest.approx(10.0)

    # Run deterministic simulation with zero noise/interruptions -> MAE and RMSE are exactly 0 across ALL stages!
    scenario = load_scenario(
        dict(
            name="det_phys_check",
            orders=[dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"])],
            config={"preparation_cv": 0.0},
        )
    )
    engine = Simulation(scenario, "fifo", predictor="physical")
    metrics = engine.run()
    assert_invariants(engine)
    err = metrics["prediction_errors"]
    assert err["predictor"] == "physical"
    for stage in ("pick", "preparation", "conveyor", "packing"):
        assert stage in err["by_stage"]
        assert err["by_stage"][stage]["count"] >= 1
        assert err["by_stage"][stage]["mae_s"] == pytest.approx(0.0)
        assert err["by_stage"][stage]["rmse_s"] == pytest.approx(0.0)
    assert metrics["pick_mae_s"] == pytest.approx(0.0)
    assert metrics["pick_rmse_s"] == pytest.approx(0.0)
    assert metrics["preparation_mae_s"] == pytest.approx(0.0)
    assert metrics["preparation_rmse_s"] == pytest.approx(0.0)


# ---------------------------------------------------------------------------
# 2. Historical Estimator Online-Only Updates, Adaptation & Zero Leakage
# ---------------------------------------------------------------------------


def test_historical_predictor_updates_only_after_real_observations_and_adapts_to_zone_drift():
    cfg = Config(pick_s=3.0)
    hist = HistoricalPredictor(prior_weight=3.0)
    assert hist.pick_seconds("Z1", cfg) == pytest.approx(3.0)  # cold-start == physical nominal

    # First observation of 6.0 s logged against pre-update prediction 3.0 s (zero in-sample leakage!).
    pre1 = hist.pick_seconds("Z1", cfg)
    hist.observe_pick("Z1", 6.0, predicted_s=pre1, time_s=10.0, item_id="O1:I1")
    # Error record captures pre-update prediction (3.0) vs actual (6.0), NOT post-update prediction!
    assert hist.errors.records[0]["predicted_s"] == pytest.approx(3.0)
    assert hist.errors.records[0]["actual_s"] == pytest.approx(6.0)
    # Posterior updated: (3*3.0 + 6.0) / (3 + 1) = 3.75 s; Z2 untouched!
    assert hist.pick_seconds("Z1", cfg) == pytest.approx(3.75)
    assert hist.pick_seconds("Z2", cfg) == pytest.approx(3.0)

    # Under persistent zone drift (Z1 actual = 6.0 s = 2x nominal), HistoricalPredictor lowers MAE & RMSE vs Physical.
    scenario = load_scenario(
        dict(
            name="zone_drift_unit",
            config={"preparation_cv": 0.15, "pick_s": 3.0},
            zone_pick_scales={"Z1": 2.0, "Z2": 1.0, "Z3": 1.0, "Z4": 0.6},
            demand={"count": 18, "min_items": 2, "max_items": 2, "interval_s": 3.0, "zone_weights": [4, 1, 1, 4]},
        ),
        seed=77,
    )
    eng_phys = Simulation(scenario, "fifo", predictor="physical")
    eng_hist = Simulation(scenario, "fifo", predictor="historical")
    m_phys = eng_phys.run()
    m_hist = eng_hist.run()
    assert_invariants(eng_phys)
    assert_invariants(eng_hist)

    assert m_hist["pick_mae_s"] < m_phys["pick_mae_s"]
    assert m_hist["pick_rmse_s"] < m_phys["pick_rmse_s"]
    # PhysicalPredictor never adapts its Z1 estimate; HistoricalPredictor moves toward Z1's actual ~6.0 s.
    assert eng_phys.predictor.pick_seconds("Z1", scenario.config) == pytest.approx(3.0)
    assert eng_hist.predictor.pick_seconds("Z1", scenario.config) > 4.5
    assert eng_hist.predictor.pick_seconds("Z4", scenario.config) < 2.6


def test_hidden_future_durations_and_zone_scales_never_leak_to_candidate_evaluator():
    scenario = load_scenario(
        dict(
            name="leak_check_pred",
            config={"preparation_cv": 0.6, "pick_s": 3.0},
            zone_pick_scales={"Z1": 2.5, "Z4": 0.5},
            orders=[
                dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"]),
                dict(id="O2", arrival_s=25.0, due_s=150.0, zones=["Z1"]),
            ],
        ),
        seed=51,
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=6, predictor="historical")
    while not any(r.state == "PICKING" for r in engine.state.robots.values()):
        engine.step(1)

    ev = CandidateEvaluator(engine)
    assert ev.base.scenario.zone_pick_scales == {}
    assert ev.base.scenario.orders == ()
    assert ev.base.scenario.incidents == ()
    assert ev.base.scenario.stream_seeds == {}

    samples_before = deepcopy(engine.predictor.samples)
    err_count_before = len(engine.predictor.errors.records)
    plan = fifo(engine.state, engine.now)
    r_base = ev.evaluate(plan)
    assert engine.predictor.samples == samples_before
    assert len(engine.predictor.errors.records) == err_count_before

    # Changing hidden zone_pick_scales on the scenario must NOT alter CandidateEvaluator output at all.
    engine_alt = deepcopy(engine)
    engine_alt.scenario = load_scenario(
        dict(
            name="leak_check_pred",
            config={"preparation_cv": 0.6, "pick_s": 3.0},
            zone_pick_scales={"Z1": 0.2, "Z4": 4.0},
            orders=[
                dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"]),
                dict(id="O2", arrival_s=25.0, due_s=150.0, zones=["Z1"]),
            ],
        ),
        seed=51,
    )
    assert CandidateEvaluator(engine_alt).evaluate(plan) == r_base


# ---------------------------------------------------------------------------
# 3. Common Random Numbers (CRN) & Stable Per-Item Duration Generation
# ---------------------------------------------------------------------------


def test_crn_identical_per_item_durations_and_robot_availability_across_all_policies():
    spec = dict(
        name="crn_uncertainty",
        config={"preparation_cv": 0.55},
        zone_pick_scales={"Z1": 1.4, "Z2": 1.1, "Z3": 0.9, "Z4": 0.8},
        demand={"count": 8, "min_items": 1, "max_items": 3, "interval_s": 3.0},
        robot_availability={
            "failure_rate_per_robot_hr": 24.0,
            "min_duration_s": 8.0,
            "max_duration_s": 16.0,
            "max_events": 2,
            "start_after_s": 5.0,
            "end_before_s": 120.0,
        },
    )
    scen_42 = load_scenario(spec, seed=42)
    scen_99 = load_scenario(spec, seed=99)
    assert scen_42.incidents != scen_99.incidents  # different external seed changes disruptions

    realized_by_policy: dict[str, dict[str, float]] = {}
    incidents_by_policy: dict[str, tuple[dict, ...]] = {}
    for policy in POLICIES:
        scen = load_scenario(spec, seed=42)
        eng = Simulation(scen, policy=policy, algorithm_seed=17 + len(policy), search_budget=4)
        eng.run()
        assert_invariants(eng)
        incidents_by_policy[policy] = scen.incidents
        realized_by_policy[policy] = {
            tid: eng.pick_duration(task) for tid, task in sorted(eng.state.tasks.items())
        }

    # Every policy sees identical per-item durations and identical robot availability failures regardless of algorithm_seed.
    ref_picks = realized_by_policy["fifo"]
    ref_inc = incidents_by_policy["fifo"]
    for policy in POLICIES[1:]:
        assert realized_by_policy[policy] == ref_picks
        assert incidents_by_policy[policy] == ref_inc

    # Different external scenario_seed produces distinct realized per-item durations.
    eng_99 = Simulation(scen_99, "fifo")
    eng_99.run()
    picks_99 = {tid: eng_99.pick_duration(task) for tid, task in sorted(eng_99.state.tasks.items())}
    assert picks_99 != ref_picks


# ---------------------------------------------------------------------------
# 4. Exact MAE / RMSE / Bias / MAPE Math & Validation Boundaries
# ---------------------------------------------------------------------------


def test_prediction_error_summary_exact_mae_rmse_bias_and_validation():
    # Pairs: (pred, actual) -> errors: +1.0, -3.0, +2.0, 0.0
    pairs = [(5.0, 4.0), (2.0, 5.0), (4.0, 2.0), (4.0, 4.0)]
    s = summarize_errors(pairs)
    assert s["count"] == 4
    assert s["mae_s"] == pytest.approx((1.0 + 3.0 + 2.0 + 0.0) / 4.0)  # 1.5
    assert s["rmse_s"] == pytest.approx(math.sqrt((1.0 + 9.0 + 4.0 + 0.0) / 4.0))  # sqrt(3.5)
    assert s["bias_s"] == pytest.approx((1.0 - 3.0 + 2.0 + 0.0) / 4.0)  # 0.0
    assert s["max_abs_error_s"] == pytest.approx(3.0)
    assert s["p95_abs_error_s"] == pytest.approx(3.0)
    assert s["mape"] == pytest.approx((1 / 4 + 3 / 5 + 2 / 2 + 0 / 4) / 4)

    assert summarize_errors([])["count"] == 0
    assert summarize_errors([])["mae_s"] is None

    # Predictor factory & validation errors.
    assert PREDICTORS == ("physical", "historical")
    assert create_predictor("physical").name == "physical"
    assert create_predictor("historical").name == "historical"
    with pytest.raises(ValueError, match="unknown predictor"):
        create_predictor("deep_rl_magic")
    with pytest.raises(ValueError, match="zone_pick_scales"):
        load_scenario(dict(orders=[dict(id="O1", zones=["Z1"])], zone_pick_scales={"Z9": 1.2}))
    with pytest.raises(ValueError, match="zone_pick_scales"):
        load_scenario(dict(orders=[dict(id="O1", zones=["Z1"])], zone_pick_scales={"Z1": 0.0}))
    with pytest.raises(ValueError, match="robot_availability"):
        load_scenario(dict(orders=[dict(id="O1", zones=["Z1"])], robot_availability={"max_events": -1}))


# ---------------------------------------------------------------------------
# 5. Separated Calibration Scenario Evaluation (Physical vs. Historical)
# ---------------------------------------------------------------------------


def test_separated_calibration_evaluation_runs_cleanly_on_disjoint_scenarios():
    cal_dir = ROOT / "experiments/calibration"
    test_dir = ROOT / "experiments/scenarios"
    # Verify calibration scenarios are strictly separate from benchmark scenarios.
    cal_names = {p.stem for p in cal_dir.glob("*.json")}
    test_names = {p.stem for p in test_dir.glob("*.json")}
    assert cal_names and cal_names.isdisjoint(test_names)

    summary = evaluate_calibration(cal_dir, policy="order_aware", first_seed=9001, seed_count=2)
    assert len(summary) == len(cal_names)
    by_name = {row["scenario"]: row for row in summary}
    assert "cal_zone_drift_uncertainty" in by_name
    # On systematic zone drift, HistoricalPredictor reduces pick MAE & RMSE relative to PhysicalPredictor.
    drift = by_name["cal_zone_drift_uncertainty"]
    assert drift["delta_historical_minus_physical"]["pick_mae_s"] < 0.0
    assert drift["delta_historical_minus_physical"]["pick_rmse_s"] < 0.0


def test_cli_runner_persists_predictor_and_error_metrics_in_run_and_summary(tmp_path):
    import csv
    import json
    from apps.runner.main import main as runner_main

    cal_file = ROOT / "experiments/calibration/cal_zone_drift_uncertainty.json"
    out_phys = tmp_path / "phys"
    out_hist = tmp_path / "hist"
    runner_main([
        "run",
        "--scenario", str(cal_file),
        "--policy", "fifo",
        "--predictor", "physical",
        "--seed", "9001",
        "--output", str(out_phys),
    ])
    runner_main([
        "run",
        "--scenario", str(cal_file),
        "--policy", "fifo",
        "--predictor", "historical",
        "--seed", "9001",
        "--output", str(out_hist),
    ])

    phys_stamp = next(out_phys.iterdir())
    hist_stamp = next(out_hist.iterdir())
    phys_run = json.loads((phys_stamp / "cal_zone_drift_uncertainty-9001-fifo/run.json").read_text())
    hist_run = json.loads((hist_stamp / "cal_zone_drift_uncertainty-9001-fifo/run.json").read_text())
    assert phys_run["predictor"] == "physical"
    assert hist_run["predictor"] == "historical"

    phys_metrics = json.loads((phys_stamp / "cal_zone_drift_uncertainty-9001-fifo/metrics.json").read_text())
    hist_metrics = json.loads((hist_stamp / "cal_zone_drift_uncertainty-9001-fifo/metrics.json").read_text())
    assert phys_metrics["prediction_errors"]["predictor"] == "physical"
    assert hist_metrics["prediction_errors"]["predictor"] == "historical"
    assert hist_metrics["pick_mae_s"] < phys_metrics["pick_mae_s"]
    assert hist_metrics["pick_rmse_s"] < phys_metrics["pick_rmse_s"]

    with (hist_stamp / "summary.csv").open() as handle:
        rows = list(csv.DictReader(handle))
    assert len(rows) == 1
    assert rows[0]["predictor"] == "historical"
    assert float(rows[0]["pick_mae_s"]) == pytest.approx(hist_metrics["pick_mae_s"])
    assert float(rows[0]["pick_rmse_s"]) == pytest.approx(hist_metrics["pick_rmse_s"])
