import { afterEach, expect, it, vi } from 'vitest';
import type { SessionFrame } from '../../../packages/contracts/research';
import { acceptsFrame, useResearch } from '../src/state/research';
import { useStore } from '../src/state/store';
const send = vi.fn(() => true);
vi.mock('../src/services/ws', () => ({ wsSend: (m: unknown) => send(m), wsConnect: vi.fn(), wsDisconnect: vi.fn() }));
afterEach(() => { send.mockClear(); useResearch.setState({ frame: null }); });
it('cannot let delayed responses or a replaced session overwrite authoritative state', () => {
    const frame = { session_id: 'one', revision: 5, generation: 0, state: { tick: 40 } } as SessionFrame;
    useResearch.getState().replace(frame);
    useResearch.getState().apply({ ...frame, revision: 4, state: { tick: 30 } } as SessionFrame);
    expect(useResearch.getState().frame?.state.tick).toBe(40);
    expect(acceptsFrame(frame, { ...frame, session_id: 'other', revision: 100 })).toBe(false);
    useResearch.getState().apply({ ...frame, revision: 6, generation: 1, state: { tick: 0 } } as SessionFrame);
    expect(useResearch.getState().frame?.state.tick).toBe(0);
    expect(useResearch.getState().frame?.generation).toBe(1);
});
it('legacy controls send commands and cannot independently advance or reset operations', async () => {
    const { simControl } = await import('../src/simulation/runner');
    const snapshot = structuredClone(useStore.getState().twin);
    snapshot.sim.tick = 250;
    useStore.setState({ source: 'online', twin: snapshot, paused: false });
    simControl.pause();
    expect(send).toHaveBeenCalledWith({ type: 'SIM_CONTROL', action: 'PAUSE' });
    expect(useStore.getState().paused).toBe(false); // waits for server acknowledgement
    useStore.setState({ source: 'offline' });
    simControl.reset();
    simControl.play(10);
    expect(useStore.getState().twin.sim.tick).toBe(250);
    expect(send).toHaveBeenCalledTimes(1);
});

it('maps explicit PACKING item ownership, robots, and carriers directly onto the 180x120m large warehouse without altering authoritative state', async () => {
    const { itemLocation, EVENT_NAMES } = await import('../src/components/research/presentation');
    const {
        LARGE_WIDTH,
        LARGE_DEPTH,
        LARGE_ZONE_BINDINGS,
        largePackingPosition,
        mapCarrierToLargeWarehouse,
        mapRobotToLargeWarehouse,
        buildSceneParitySnapshot,
    } = await import('../src/components/research/scene/researchWarehouseAdapter');
    const mockState = {
        time_s: 12.5,
        tick: 125,
        policy: 'gwo_integrated',
        policy_code: 'P1',
        config: {
            belt_length_m: 48,
            zones: [
                { id: 'Z1', entry_m: 0, robots: 2, buffer_slots: 4, pick_distance_m: 6 },
                { id: 'Z2', entry_m: 12, robots: 2, buffer_slots: 4, pick_distance_m: 6 },
                { id: 'Z3', entry_m: 24, robots: 2, buffer_slots: 4, pick_distance_m: 6 },
                { id: 'Z4', entry_m: 36, robots: 2, buffer_slots: 4, pick_distance_m: 6 },
            ],
            consolidation_slots: 8,
            packing_stations: 2,
        },
        robots: [{ id: 'R1', zone_id: 'Z1', lane: 0, state: 'MOVING_TO_PICK', task_id: 'T:O1:I1', distance_m: 3, position: [0, 0, -6], phase_started_s: 10 }],
        carriers: [{ id: 'C:O1:I1', item_id: 'O1:I1', order_id: 'O1', zone_id: 'Z1', task_id: 'T:O1:I1', state: 'PACKING', position_m: 48, entered_s: 12.5, arrived_s: 60.5 }],
        packing: [{ id: 'P1', order_id: 'O1', item_ids: ['O1:I1'], remaining_s: 8, failed_until_s: null }],
        packages: [],
        consolidation: { reserved_slots: 0, capacity_slots: 8, orders: {} },
        belt: { stopped: false, reservations: [] },
        decisions: [],
        metrics: { completed_orders: 0, open_orders: 1 },
        orders: [],
    } as unknown as SessionFrame['state'];
    expect(LARGE_WIDTH).toBe(180);
    expect(LARGE_DEPTH).toBe(120);
    expect(LARGE_ZONE_BINDINGS.map(b => b.displayName)).toEqual(['Zone 1', 'Zone 2', 'Zone 3', 'Zone 4']);
    expect(itemLocation('PACKING:P1', mockState)).toBe('P1 · paketleme istasyonunda');
    expect(EVENT_NAMES.ORDER_READY_FOR_PACKING).toBeTruthy();
    expect(EVENT_NAMES.PLAN_SELECTED).toBeTruthy();
    const carrierPose = mapCarrierToLargeWarehouse(mockState.carriers[0], mockState);
    const stationPos = largePackingPosition(0);
    expect(carrierPose.position[0]).toBeCloseTo(stationPos[0] - 1.5);
    expect(carrierPose.position[2]).toBeCloseTo(stationPos[2] - 0.5);
    // Verify 4-item order in PACKING gets 4 strictly distinct bench coordinates (zero modulo wrap)
    const fourPacking = {
        ...mockState,
        carriers: [0, 1, 2, 3].map(i => ({
            ...mockState.carriers[0],
            id: `C:O1:I${i + 1}`,
            item_id: `O1:I${i + 1}`,
            task_id: `T:O1:I${i + 1}`,
        })),
    } as unknown as SessionFrame['state'];
    const packingCoords = new Set(fourPacking.carriers.map(c => mapCarrierToLargeWarehouse(c, fourPacking).position.join(',')));
    expect(packingCoords.size).toBe(4);
    const robotPose = mapRobotToLargeWarehouse(mockState.robots[0], mockState);
    expect(robotPose.position[0]).toBeGreaterThan(2);
    expect(robotPose.position[0]).toBeLessThan(90);
    expect(robotPose.position[2]).toBeGreaterThan(15);
    expect(robotPose.position[2]).toBeLessThan(57);
    const parity = buildSceneParitySnapshot(mockState);
    expect(parity.scene_kind).toBe('large_warehouse_unified');
    expect(parity.mini_scene_removed).toBe(true);
    expect(parity.warehouse_profile).toBe('benchmark_4zone');
    expect(parity.coordinate_source).toBe('projected_benchmark_4zone');
    expect(parity.rack_count).toBe(247);
    expect(parity.zone_labels).toEqual(['Zone 1 (Z1)', 'Zone 2 (Z2)', 'Zone 3 (Z3)', 'Zone 4 (Z4)']);

    // Verify large_warehouse_v1 consumes authoritative Python physical coordinates DIRECTLY (zero remapping/modulo)
    const largeState = {
        ...mockState,
        config: { ...mockState.config, warehouse_profile: 'large_warehouse_v1', belt_length_m: 523.7 },
        robots: [{ id: 'Z4-R1', zone_id: 'Z4', lane: 0, state: 'MOVING_TO_PICK', task_id: 'T:O1:I1', distance_m: 28.0, position: [152.5, 0, 88.5], heading: Math.PI, route_distance_m: 61.5, phase_started_s: 10 }],
        carriers: [{ id: 'C:O1:I1', item_id: 'O1:I1', order_id: 'O1', zone_id: 'Z4', task_id: 'T:O1:I1', state: 'ON_BELT', position_m: 120.0, world_position: [152.0, 1.18, -4.0], world_yaw: Math.PI, segment_id: 'PERIM-NORTH-02', entered_s: 12.5, arrived_s: null }],
        packing: [{ id: 'P1', physical_id: 'PACK-01', world_position: [104.0, 0, 104.0], order_id: null, item_ids: [], remaining_s: 0, failed_until_s: null }],
        consolidation: { reserved_slots: 1, capacity_slots: 20, orders: { O1: 1 }, slot_map: { 'O1:I1': 'SORT-01:S1' } },
        topology: {
            profile_id: 'large_warehouse_v1',
            layout_id: 'waretwin-large-conveyor-v2',
            layout_sha256: 'abc123',
            dimensions_m: [180, 120, 14],
            rack_count: 247,
            belt_length_m: 523.7,
            conveyor_segment_count: 24,
            main_loop_segments: [],
            zones: {},
            packing_stations: {},
            consolidation_stations: [],
            consolidation_slots_coords: { 'SORT-01:S1': [5.5, 1.12, 104.0] },
            charging_capacity: 16,
            charging_stations_total: 16,
            occupied_charging_bays: 0,
            charging_bays: {},
        },
    } as unknown as SessionFrame['state'];
    const authRobotPose = mapRobotToLargeWarehouse(largeState.robots[0], largeState);
    expect(authRobotPose.position).toEqual([152.5, 0, 88.5]);
    expect(authRobotPose.heading).toBe(Math.PI);
    const authCarrierPose = mapCarrierToLargeWarehouse(largeState.carriers[0], largeState);
    expect(authCarrierPose.position).toEqual([152.0, 1.18, -4.0]);
    expect(authCarrierPose.yaw).toBe(Math.PI);
    const largeParity = buildSceneParitySnapshot(largeState);
    expect(largeParity.warehouse_profile).toBe('large_warehouse_v1');
    expect(largeParity.coordinate_source).toBe('authoritative_python_physical');
    expect(largeParity.overlapping_physical_resources).toBe(0);
});

it('exposes consistent B1–P1 policy codes, identifiers, and descriptions matching backend specs', async () => {
    const { POLICY_LIST, POLICY_SPECS, POLICY_NAMES, policyLabel, policyDescription } = await import('../src/components/research/presentation');
    expect(POLICY_LIST.map(p => p.id)).toEqual(['fifo', 'order_aware', 'gwo_conveyor', 'local_search', 'gwo_integrated']);
    expect(POLICY_LIST.map(p => p.code)).toEqual(['B1', 'B2', 'B3', 'B4', 'P1']);
    expect(POLICY_SPECS.gwo_conveyor.modifies_preparation).toBe(false);
    expect(POLICY_SPECS.gwo_conveyor.modifies_conveyor).toBe(true);
    expect(POLICY_SPECS.local_search.modifies_preparation).toBe(true);
    expect(POLICY_SPECS.local_search.modifies_conveyor).toBe(true);
    expect(POLICY_SPECS.gwo_integrated.modifies_preparation).toBe(true);
    expect(POLICY_SPECS.gwo_integrated.modifies_conveyor).toBe(true);
    for (const spec of POLICY_LIST) {
        expect(POLICY_NAMES[spec.id]).toContain(spec.code);
        expect(policyLabel(spec.id)).toContain(spec.code);
        expect(policyDescription(spec.id)).toBe(spec.description);
    }
    const overridden = POLICY_LIST.map(p => p.id === 'fifo' ? { ...p, description: 'API authoritative description' } : p);
    expect(policyDescription('fifo', overridden)).toBe('API authoritative description');

    const { INTERRUPTION_MODE_LIST, INTERRUPTION_MODE_SPECS, interruptionModeLabel, interruptionModeDescription } = await import('../src/components/research/presentation');
    expect(INTERRUPTION_MODE_LIST.map(m => m.id)).toEqual(['replanning', 'simple_repair']);
    expect(interruptionModeLabel('replanning')).toBeTruthy();
    expect(interruptionModeLabel('simple_repair')).toBeTruthy();
    expect(interruptionModeDescription('simple_repair')).toBe(INTERRUPTION_MODE_SPECS.simple_repair.description);
    const customModes = INTERRUPTION_MODE_LIST.map(m => m.id === 'simple_repair' ? { ...m, description: 'Server H3 description' } : m);
    expect(interruptionModeDescription('simple_repair', customModes)).toBe('Server H3 description');
});

it('covers all 13 frozen scenario regimes, predictors, triggers, and verified CSV import without fabricating search stats', async () => {
    const { SCENARIO_NAMES, PREDICTOR_NAMES, TRIGGER_NAMES } = await import('../src/components/research/presentation');
    const expectedScenarios = [
        'low_load', 'medium_load', 'near_capacity',
        'balanced', 'hot_zone', 'single_zone_orders', 'multi_zone',
        'limited_buffer', 'slow_packing',
        'preparation_uncertainty', 'robot_failure', 'belt_stop', 'packing_outage',
    ];
    for (const sc of expectedScenarios) {
        expect(SCENARIO_NAMES[sc]).toBeTruthy();
    }
    expect(PREDICTOR_NAMES.historical).toBeTruthy();
    expect(PREDICTOR_NAMES.physical).toBeTruthy();
    expect(TRIGGER_NAMES.belt_stop).toBeTruthy();
    expect(TRIGGER_NAMES.preparation_delay).toBeTruthy();

    const { parseImportedCsv } = await import('../src/components/research/ExperimentComparisonDashboard');
    const csv = [
        'scenario,policy,policy_code,interruption_mode,arrived_orders,completed_orders,open_orders,mean_completion_s,median_completion_s,p95_completion_s,target_miss_rate,completed_orders_per_sim_hour,mean_decision_ms,feasible_candidate_ratio,evaluations,fallback_decisions',
        'multi_zone,order_aware,B2,replanning,12,12,0,94.0,91.0,115.0,0.08,110.0,0.5,,0,0',
        'multi_zone,gwo_integrated,P1,replanning,12,12,0,82.5,80.0,101.0,0.00,126.0,21.4,0.96,120,0',
    ].join('\n');
    const imported = parseImportedCsv(csv);
    const b2 = imported.descriptive_by_scenario?.multi_zone?.['order_aware:replanning'];
    const p1 = imported.descriptive_by_scenario?.multi_zone?.['gwo_integrated:replanning'];
    expect(b2?.search_statistics.uses_search).toBe(false);
    expect(b2?.search_statistics.mean_feasible_candidate_ratio).toBeNull();
    expect(p1?.search_statistics.uses_search).toBe(true);
    expect(p1?.search_statistics.mean_feasible_candidate_ratio).toBeCloseTo(0.96);
    expect(p1?.mean_completion_s.mean).toBeCloseTo(82.5);
});

it('keeps Models & Orchestration architecture profiles strictly aligned with B1–P1 policy specs and hard physical invariants', async () => {
    const { MODEL_PROFILES, HARD_INVARIANTS, H3_MODE_COMPARISON } = await import('../src/components/research/modelProfiles');
    const { POLICY_SPECS } = await import('../src/components/research/presentation');
    expect(MODEL_PROFILES.map(m => m.id)).toEqual(['fifo', 'order_aware', 'gwo_conveyor', 'local_search', 'gwo_integrated']);
    for (const profile of MODEL_PROFILES) {
        const spec = POLICY_SPECS[profile.id];
        expect(profile.code).toBe(spec.code);
        expect(profile.levers.robotAssignment).toBe('locked_invariant');
        expect(profile.levers.consolidationAdmission).toBe('locked_invariant');
        expect(profile.levers.beltHeadway).toBe('locked_invariant');
        expect(profile.levers.packing).toBe('locked_invariant');
        expect(profile.levers.preparation === 'optimized').toBe(spec.modifies_preparation);
        expect(profile.levers.conveyor === 'optimized').toBe(spec.modifies_conveyor);
    }
    expect(HARD_INVARIANTS).toHaveLength(7);
    expect(Object.keys(H3_MODE_COMPARISON).sort()).toEqual(['replanning', 'simple_repair']);
});
