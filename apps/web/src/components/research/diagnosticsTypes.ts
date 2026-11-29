import type { InterruptionMode, Policy, PolicyCode } from '../../../../../packages/contracts/research';

export interface ObjectiveOrderRow {
    order_id: string;
    arrival_s: number;
    due_s: number;
    item_count: number;
    zones: string[];
    predicted_completion_s: number | null;
    predicted_flow_s: number | null;
    contribution_s: number | null;
    completion_source: string;
    actual_completed_s: number | null;
    actual_flow_s: number | null;
}

export interface CandidateObjectiveBreakdown {
    label: string;
    evaluation?: number;
    operator?: string | null;
    generation?: number | null;
    wolf_index?: number | null;
    duplicate?: boolean;
    cohort_size: number;
    cohort: string[];
    feasible: boolean;
    resolved: boolean;
    classification: string;
    score: number | null;
    predicted_objective_s: number | null;
    total_predicted_flow_s: number | null;
    has_incomplete_penalty: boolean;
    timed_out: boolean;
    infeasibility_reason: string | null;
    completed_in_horizon: number;
    completed_by_completion_rule: number;
    open_orders_after_rollout: number;
    orders: ObjectiveOrderRow[];
}

export interface ObjectiveInspectorData {
    equation: string;
    uses_candidate_search: boolean;
    non_search_reason: string | null;
    decision_time_s: number;
    cohort: string[];
    cohort_size: number;
    predicted_objective_s: number | null;
    objective_classification: string | null;
    estimated_schedule_mean_s: number | null;
    selected_candidate: CandidateObjectiveBreakdown | null;
    evaluated_candidates: CandidateObjectiveBreakdown[];
    decision_variables: { preparation_priority: string; conveyor_priority: string };
    constraints: { id: string; label: string; expression: string }[];
    parameters: Record<string, unknown>;
}

export interface GwoLeaderSummary {
    wolf_index: number;
    score: number;
    preparation_keys: number[] | null;
    conveyor_keys: number[];
    preparation: string[];
    conveyor: string[];
}

export interface GwoWolfEvaluation {
    evaluation: number;
    generation: number;
    wolf_index: number;
    operator: string;
    preparation_keys: number[] | null;
    conveyor_keys: number[];
    decoded_preparation: string[];
    decoded_conveyor: string[];
    feasible: boolean;
    classification: string | null;
    score: number | null;
    predicted_objective_s: number | null;
    duplicate: boolean;
    incumbent_improved: boolean;
    best_score_after: number | null;
}

export interface GwoGenerationDetail {
    generation: number;
    phase: string;
    a: number | null;
    alpha: GwoLeaderSummary | null;
    beta: GwoLeaderSummary | null;
    delta: GwoLeaderSummary | null;
    wolves_evaluated: number;
    feasible_count: number;
    best_score: number | null;
}

export interface GwoTraceData {
    policy: Policy;
    conveyor_only: boolean;
    task_ids: string[];
    dimensions: number;
    population_size: number;
    configured_population_size: number | null;
    budget: number;
    max_generations: number;
    completed_generations: number;
    warm_start_seeds: { source: string; wolf_index: number; score: number | null; feasible: boolean }[];
    fallback: boolean;
    fallback_reason: string | null;
    final_leaders: {
        alpha: GwoLeaderSummary | null;
        beta: GwoLeaderSummary | null;
        delta: GwoLeaderSummary | null;
    };
    generations: GwoGenerationDetail[];
    wolf_evaluations: GwoWolfEvaluation[];
    equations: {
        coefficient: string;
        encircling: string;
        position_update: string;
        decoding: string;
        parameters: Record<string, unknown>;
    };
}

export interface LocalSearchMove {
    evaluation: number;
    kind: 'seed' | 'neighborhood';
    operator: string;
    scope: string;
    changed_preparation: { task_id: string; from_index: number; to_index: number; shift: number }[];
    changed_conveyor: { task_id: string; from_index: number; to_index: number; shift: number }[];
    incumbent_score_before: number | null;
    candidate_score: number | null;
    delta_s: number | null;
    accepted: boolean;
    duplicate: boolean;
}

export interface ZoneAgentSummary {
    zone_id: string;
    queued_tasks: number;
    preparing_tasks: number;
    ready_carriers: number;
    buffer_claims: number;
    buffer_slots: number;
    buffer_utilization_ratio: number;
    backpressure_active: boolean;
    robots_total: number;
    robots_active: number;
    robots_idle: number;
    robots_failed: number;
    robots_charging: number;
    demand_share: number;
    robot_assignments: { robot_id: string; state: string; task_id: string | null; order_id: string | null }[];
}

export interface ExplainableTaskRow {
    task_id: string;
    order_id: string;
    zone_id: string;
    status: string;
    robot_id: string | null;
    arrival_s: number;
    due_s: number;
    missing_components: number;
    is_last_missing: boolean;
    prep_rank: number | null;
    conveyor_rank: number | null;
    planned_start_s: number | null;
    planned_ready_s: number | null;
    planned_entry_s: number | null;
    planned_exit_s: number | null;
    reason?: string;
}

export interface ExplainabilityData {
    policy: Policy;
    policy_code: PolicyCode;
    policy_name: string;
    uses_search: boolean;
    rule_summary: string;
    controlled_variables: string[];
    fixed_variables: string[];
    eligible_tasks: ExplainableTaskRow[];
    deferred_tasks: ExplainableTaskRow[];
    local_search_moves: LocalSearchMove[];
    zone_agent_decisions: ZoneAgentSummary[];
    constraint_checks: { code: string; name: string; passed: boolean }[];
}

export interface ResourceSnapshot {
    time_s: number;
    belt_stopped: boolean;
    belt_restore_at_s: number | null;
    on_belt_carriers: number;
    failed_robots: string[];
    charging_robots: string[];
    idle_robots: string[];
    active_robots: string[];
    failed_packing_stations: string[];
    busy_packing_stations: string[];
    local_buffer_claims: Record<string, number>;
    local_buffer_capacities: Record<string, number>;
    consolidation_reserved: number;
    consolidation_capacity: number;
    open_orders: number;
    waiting_admission: number;
    waiting_packing: number;
}

export interface ReplanningDiffData {
    decision_id: string;
    time_s: number;
    plan_version: number | null;
    trigger: string;
    triggers: string[];
    response_type: string | null;
    interruption_mode: InterruptionMode;
    resource_state_before: ResourceSnapshot;
    resource_state_after: ResourceSnapshot;
    invalidated_reservations: { task_id: string; order_id: string; zone_id: string; old_entry_s: number; reason: string }[];
    preserved_commitments: { task_id: string; order_id: string; zone_id: string; entry_s: number; exit_s: number }[];
    changed_priorities?: {
        preparation_changed: boolean;
        conveyor_changed: boolean;
        any_changed: boolean;
        preparation_rank_shifts: Record<string, number>;
        conveyor_rank_shifts: Record<string, number>;
        preparation_changed_count: number;
        conveyor_changed_count: number;
    };
    original_plan?: { preparation: string[]; conveyor: string[] };
    revised_plan?: { preparation: string[]; conveyor: string[] };
    comparable_objective: {
        comparable: boolean;
        cohort: string[];
        cohort_size: number;
        original_plan_objective_s: number | null;
        original_plan_feasible: boolean | null;
        revised_plan_objective_s: number | null;
        revised_plan_feasible: boolean | null;
        delta_revised_minus_original_s: number | null;
        simple_repair_counterfactual_objective_s: number | null;
        simple_repair_counterfactual_feasible: boolean | null;
        delta_replan_minus_simple_repair_s: number | null;
        note: string;
    };
    recovery_metrics: {
        recovery_duration_s: number | null;
        reservation_revisions_cumulative: number;
        overdue_open_orders: number;
    };
}

export interface DecisionDiagnosticRecord {
    decision_id: string;
    time_s: number;
    policy: Policy;
    policy_code: PolicyCode;
    trigger: string;
    plan_version: number | null;
    objective_inspector: ObjectiveInspectorData;
    gwo_trace: GwoTraceData | null;
    explainability: ExplainabilityData;
    replanning_diff: ReplanningDiffData;
}

export interface WorkloadTelemetry {
    time_s: number;
    arrived_orders: number;
    scheduled_total_orders: number;
    scenario_arrival_rate_per_min: number;
    observed_arrival_rate_per_min: number;
    multi_zone_order_ratio: number;
    zone_demand_share: Record<string, number>;
    robot_utilization: {
        active: number;
        idle: number;
        failed: number;
        charging: number;
        total: number;
        active_ratio: number;
        available_ratio: number;
    };
    conveyor_occupancy: {
        on_belt_carriers: number;
        max_headway_slots: number;
        occupancy_ratio: number;
        belt_stopped: boolean;
        belt_speed_mps: number;
        headway_m: number;
    };
    consolidation_saturation: {
        reserved_slots: number;
        capacity_slots: number;
        utilization_ratio: number;
        saturated: boolean;
        waiting_admission_orders: number;
    };
    packing_saturation: {
        busy_stations: number;
        failed_stations: number;
        total_stations: number;
        utilization_ratio: number;
        waiting_packing_orders: number;
    };
    queue_depths: {
        waiting_admission: number;
        queued_tasks: number;
        local_buffer_waiting: number;
        waiting_packing: number;
    };
    zone_agents: ZoneAgentSummary[];
    bottlenecks: { resource: string; kind: string; severity: string; detail: string }[];
    config_summary: Record<string, number>;
}

export interface RobotObservationData {
    robot_id: string;
    zone_id: string;
    lane: number;
    distance_m: number;
    position: [number, number, number];
    state: string;
    eligible: boolean;
    battery_suitable: boolean;
    jobs_since_charge: number;
    battery_tasks_limit: number;
    charging: boolean;
    failed: boolean;
    failed_until_s: number | null;
    active_task_id: string | null;
    expected_available_s: number;
}

export interface ZoneObservationData {
    zone_id: string;
    observation_revision: number;
    time_s: number;
    tick: number;
    entry_m: number;
    pick_distance_m: number;
    robot_ids: string[];
    robots: RobotObservationData[];
    eligible_robots: number;
    active_tasks: string[];
    queued_tasks: string[];
    prepared_items: string[];
    estimated_preparation_times: Record<string, number>;
    local_buffer_capacity: number;
    actual_buffer_occupancy: number;
    reserved_buffer_capacity: number;
    failed_resources: string[];
    local_workload: number;
    deferred_tasks: { task_id: string; order_id: string; reason: string }[];
    local_constraints: Record<string, boolean>;
}

export interface ZoneExecutionFeedbackData {
    zone_id: string;
    time_s: number;
    tick: number;
    plan_version: number | null;
    accepted_tasks: { task_id: string; order_id: string; robot_id: string; expected_ready_s: number }[];
    deferred_tasks: { task_id: string; order_id: string; reason: string }[];
    charging_started: string[];
    active_interruptions: string[];
    completed_ready_tasks: string[];
}

export interface GlobalObservationData {
    observation_revision: number;
    time_s: number;
    tick: number;
    plan_version: number;
    zone_observations: Record<string, ZoneObservationData>;
    known_orders: {
        order_id: string;
        status: string;
        arrival_s: number;
        due_s: number;
        admitted_s: number | null;
        completed_s: number | null;
        item_ids: string[];
        missing_count: number;
        in_consolidation: boolean;
    }[];
    missing_components: Record<string, string[]>;
    item_locations: Record<string, string>;
    conveyor_state: {
        belt_length_m: number;
        belt_speed_mps: number;
        carrier_length_m: number;
        safe_gap_m: number;
        headway_m: number;
        stopped: boolean;
        restore_at_s: number | null;
        on_belt_count: number;
    };
    carrier_positions: { carrier_id: string; order_id: string; zone_id: string; state: string; position_m: number }[];
    merge_availability: Record<string, { entry_m: number; clear_now: boolean; blocking_carriers: string[]; upcoming_reservations: number }>;
    active_reservations: Record<string, unknown>[];
    consolidation_state: {
        capacity_slots: number;
        reserved_slots: number;
        actual_occupancy: number;
        available_slots: number;
        saturated: boolean;
        admitted_orders: Record<string, number>;
    };
    packing_stations: { station_id: string; order_id: string | null; busy: boolean; failed: boolean; failed_until_s: number | null }[];
    packing_queue: string[];
    active_interruptions: {
        belt_stopped: boolean;
        belt_restore_at_s: number | null;
        failed_robots: string[];
        failed_packing_stations: string[];
    };
    preserved_commitments: { task_id: string; order_id: string; zone_id: string; entry_s: number; exit_s: number }[];
}

export interface CoordinatorCycleData {
    cycle_id: number;
    time_s: number;
    tick: number;
    observation_revision: number;
    plan_version: number;
    previous_plan_version: number;
    policy: Policy;
    policy_code: PolicyCode;
    interruption_mode: InterruptionMode;
    trigger: string;
    triggers: string[];
    replanned: boolean;
    response_type: string;
    decision_id: string | null;
    input_zone_ids: string[];
    approved_preparation_order: string[];
    approved_conveyor_order: string[];
    admitted_orders: string[];
    candidate_evaluations: number;
    predicted_objective_s: number | null;
    compute_ms: number;
    reservation_revisions_cumulative: number;
    preserved_commitments_count: number;
    invalidated_reservations_count: number;
    active_constraints: Record<string, unknown>;
    zone_feedback: Record<string, ZoneExecutionFeedbackData>;
}

export interface AgentOrchestrationPayload {
    architecture_flow: string[];
    policy?: Policy;
    policy_code?: PolicyCode;
    policy_name?: string;
    interruption_mode?: InterruptionMode;
    plan_version?: number;
    time_s?: number;
    tick?: number;
    current_observation: GlobalObservationData | null;
    latest_cycle: CoordinatorCycleData | null;
    recent_cycles: CoordinatorCycleData[];
}

export interface SessionDiagnosticsResponse {
    session_id: string;
    revision: number;
    generation: number;
    time_s: number;
    policy: Policy;
    interruption_mode: InterruptionMode;
    predictor: string;
    core_source_sha256: string | null;
    workload: WorkloadTelemetry;
    agent_orchestration?: AgentOrchestrationPayload;
    decisions: DecisionDiagnosticRecord[];
}

export interface ArenaLaneFrame {
    key: string;
    policy: Policy;
    policy_code: PolicyCode;
    policy_name: string;
    interruption_mode: InterruptionMode;
    uses_search: boolean;
    tick: number;
    time_s: number;
    finished: boolean;
    metrics: Record<string, number | null>;
    workload: WorkloadTelemetry;
    belt: { stopped: boolean; restore_at_s: number | null; length_m: number };
    consolidation: { reserved_slots: number; capacity_slots: number; active_orders: number };
    packing: { id: string; order_id: string | null; remaining_s: number; failed: boolean }[];
    robots_2d: { id: string; zone_id: string; lane: number; state: string; x: number; z: number; distance_m: number; task_id: string | null }[];
    carriers_2d: { id: string; order_id: string; zone_id: string; state: string; position_m: number }[];
    latest_decision: {
        id: string;
        time_s: number;
        trigger: string;
        plan_version: number | null;
        response_type: string | null;
        predicted_objective_s: number | null;
        estimated_mean_completion_s: number | null;
        evaluations: number;
        compute_ms: number;
        explanation: string;
        preparation: string[];
        conveyor: string[];
    } | null;
}

export interface ArenaFrame {
    arena_id: string;
    comparison_scope: string;
    statistical_note: string;
    scenario: string;
    scenario_seed: number;
    algorithm_seed: number;
    search_budget: number;
    population_size: number | null;
    predictor: string;
    revision: number;
    generation: number;
    paused: boolean;
    speed: number;
    error: string | null;
    time_s: number;
    finished: boolean;
    config: { zones: { id: string; entry_m: number; robots: number; buffer_slots: number; pick_distance_m: number }[]; belt_length_m: number };
    lanes: ArenaLaneFrame[];
}

export interface SavedCaseSummary {
    case_id: string;
    name: string;
    notes: string;
    saved_at_utc: string;
    scenario: string;
    scenario_seed: number;
    policy: Policy;
    interruption_mode: InterruptionMode;
    completed_orders?: number;
    open_orders?: number;
    mean_completion_s?: number | null;
}

export interface BatchJobData {
    job_id: string;
    status: 'RUNNING' | 'COMPLETED' | 'FAILED';
    started_at_utc: string;
    finished_at_utc: string | null;
    error: string | null;
    request: Record<string, unknown>;
    total_runs: number;
    completed_runs: number;
    core_source_sha256: string | null;
    summary: {
        policies?: Record<string, {
            policy: Policy;
            policy_code: PolicyCode;
            interruption_mode: InterruptionMode;
            uses_search: boolean;
            n_runs: number;
            complete_runs: number;
            total_open_orders: number;
            mean_completion_s: number | null;
            median_completion_s: number | null;
            sd_completion_s: number | null;
            mean_p95_s: number | null;
            mean_target_miss_rate: number | null;
            mean_decision_ms: number | null;
            mean_feasible_ratio: number | null;
        }>;
        paired_comparisons?: {
            label: string;
            treatment: string;
            control: string;
            n_pairs: number;
            mean_delta_s: number;
            median_delta_s: number;
            pct_delta: number | null;
            bootstrap95_ci: [number, number] | null;
            wins: number;
            ties: number;
            losses: number;
        }[];
    };
    runs: Record<string, unknown>[];
}
