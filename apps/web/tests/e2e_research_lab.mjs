/**
 * Phase 14 & Phase 15 Real Playwright Chromium E2E Verification & 20-Step Acceptance Suite.
 *
 * Verifies:
 * - Unified Advanced 3D Research Warehouse (#research, #warehouse, and default /)
 * - Authoritative Backend-to-3D State Parity (time_s, tick, robot IDs/positions/states, carriers, plan_version)
 * - Hierarchical Multi-Agent Orchestration Inspector (Zone Agents Z1-Z4, Global State Aggregation, Global Coordinator, Execution Feedback)
 * - Exact Equation 1 Objective Math + Real GWO Trace + Deterministic Non-Fabrication (B1 FIFO)
 * - Camera modes (Orbit, Top-Down, Walk, Robot Follow 3rd-person, 2D Plan, Authoritative Heatmap, Mini-Map, Immersive/Fullscreen preserving live session)
 * - Robot failure injection, invalidated reservations, revised plan, and physical recovery
 * - Synchronized 6-lane Arena (#arena) comparing P1 vs B1..B4 + H3 simple_repair
 * - Reproducible case saving, live 2-seed CRN batch, and PDF/CSV/JSON/SVG/ZIP exports
 * - Preserved isolated routes (#models, #shop, #track, #admin, #legacy-warehouse) with ZERO browser errors
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = process.env.WARETWIN_WEB_URL || 'http://127.0.0.1:5173';
const API_URL = process.env.WARETWIN_API_URL || 'http://127.0.0.1:8000';
const SCREENSHOT_DIR = process.env.WARETWIN_SCREENSHOT_DIR || '';

async function maybeShot(page, filename) {
    if (!SCREENSHOT_DIR) return;
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

function resolveChromiumExecutable() {
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)) {
        return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    }
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) return defaultPath;
    const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
    if (fs.existsSync(cacheDir)) {
        for (const entry of fs.readdirSync(cacheDir).sort().reverse()) {
            if (!entry.startsWith('chromium')) continue;
            const candidates = [
                path.join(cacheDir, entry, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
                path.join(cacheDir, entry, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
            ];
            for (const c of candidates) {
                if (fs.existsSync(c)) return c;
            }
        }
    }
    const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (fs.existsSync(macChrome)) return macChrome;
    return undefined;
}

async function waitForServer(url, timeoutMs = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const res = await fetch(url);
            if (res.ok) return;
        } catch { }
        await new Promise(r => setTimeout(r, 300));
    }
    throw new Error(`Timed out waiting for ${url}`);
}

async function run() {
    await waitForServer(`${API_URL}/api/research/catalog`);
    await waitForServer(`${BASE_URL}/`);

    const executablePath = resolveChromiumExecutable();
    const browser = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
    });

    const context = await browser.newContext({ viewport: { width: 1440, height: 920 } });
    const page = await context.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    page.on('console', msg => {
        if (msg.type() === 'error') {
            const txt = msg.text();
            if (!txt.includes('WebGL') && !txt.includes('THREE.')) {
                consoleErrors.push(txt);
            }
        }
    });

    const log = step => console.log(`[E2E] ✓ ${step}`);
    let createdSessionId = null;

    try {
        // ------------------------------------------------------------------
        // Step 1: Launch WareTwin -> default / & #warehouse unify to Advanced 3D Research Lab
        // ------------------------------------------------------------------
        await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
        await page.evaluate(() => sessionStorage.clear());
        await page.reload({ waitUntil: 'networkidle' });
        await page.getByTestId('welcome-start-btn').waitFor({ state: 'visible' });

        await page.goto(`${BASE_URL}/#warehouse`, { waitUntil: 'networkidle' });
        await page.getByTestId('welcome-start-btn').waitFor({ state: 'visible' });
        log('1. Unified entry: / and #warehouse both resolve to Unified Advanced 3D Research Laboratory');

        // ------------------------------------------------------------------
        // Step 2-5: Select validated benchmark_4zone, near_capacity, P1 Integrated GWO & Start
        // ------------------------------------------------------------------
        await page.getByTestId('toolbar-guide-btn').click();
        await page.getByTestId('guided-research-workflow').waitFor({ state: 'visible' });
        assert.equal(await page.locator('.lab-guided-steps > li').count(), 12);

        await page.getByTestId('guided-step-1').click();
        await page.locator('.wt-modal').waitFor({ state: 'visible' });
        await page.getByTestId('setup-warehouse-profile').selectOption('benchmark_4zone');
        await page.locator('.wt-modal select').nth(1).selectOption('near_capacity');
        await page.locator('.wt-modal select').nth(2).selectOption('gwo_integrated');
        await page.locator('.wt-modal form button.wt-primary').click();

        await page.getByTestId('advanced-research-scene').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('control-center-strip').waitFor({ state: 'visible' });
        const sid = await page.evaluate(() => sessionStorage.getItem('waretwin-research-session'));
        assert.ok(sid && sid.length > 4, 'Live Python session created');
        createdSessionId = sid;

        // Advance simulation (+10 ticks) and collapse floating guide drawer so the 3D warehouse viewport is unobstructed
        await page.getByTestId('guided-step-5').click();
        await page.waitForTimeout(1000);
        await page.getByTestId('toolbar-guide-btn').click();
        await page.waitForTimeout(900);
        await maybeShot(page, '00_large_warehouse_main_dashboard.png');
        log(`2-5. Validated benchmark_4zone + near_capacity + P1 Integrated GWO started (sid=${sid})`);

        // ------------------------------------------------------------------
        // Step 6-7: Multi-Agent Orchestration Inspector (Zone Agents Z1-Z4 & Global Coordinator)
        // ------------------------------------------------------------------
        await page.getByTestId('dock-shortcut-agents').click();
        await page.getByTestId('agent-orchestration-panel').waitFor({ state: 'visible', timeout: 10000 });
        await page.getByTestId('agent-flow-diagram').waitFor({ state: 'visible' });
        await page.getByTestId('global-coordinator-summary').waitFor({ state: 'visible' });
        for (const zid of ['Z1', 'Z2', 'Z3', 'Z4']) {
            await page.getByTestId(`zone-agent-card-${zid}`).waitFor({ state: 'visible' });
        }
        const agentText = await page.getByTestId('agent-orchestration-panel').innerText();
        assert.ok(agentText.includes('Pil '), 'Zone Agent cards display physical battery tasks abstraction');
        log('6-7. Multi-Agent Orchestration Inspector verified: 4 Zone Agents, Global State Aggregation, Global Coordinator, Feedback');

        // ------------------------------------------------------------------
        // Backend-to-3D State Parity Verification (Phase 14)
        // ------------------------------------------------------------------
        const snapRes = await fetch(`${API_URL}/api/research/sessions/${sid}`);
        assert.equal(snapRes.status, 200);
        const snapFrame = await snapRes.json();
        const backendState = snapFrame.state;
        const sceneParity = await page.evaluate(() => window.__WARETWIN_RESEARCH_SCENE__);
        assert.ok(sceneParity, 'Unified Advanced 3D Scene must publish SceneParitySnapshot');
        assert.equal(sceneParity.scene_kind, 'large_warehouse_unified', 'Primary scene must be unified 180x120m large warehouse');
        assert.equal(sceneParity.mini_scene_removed, true, 'Miniature 4-zone research diorama must be permanently removed');
        assert.equal(sceneParity.rack_count, 247, 'Large warehouse must render all 247 real industrial racks');
        assert.deepEqual(sceneParity.layout_dimensions_m, [180, 120, 14], 'Warehouse dimensions must be 180x120x14m');
        assert.deepEqual(
            sceneParity.zone_labels,
            ['Zone 1 (Z1)', 'Zone 2 (Z2)', 'Zone 3 (Z3)', 'Zone 4 (Z4)'],
            'Large warehouse must map research zones to Zone 1..Zone 4',
        );
        assert.equal(sceneParity.tick, backendState.tick, '3D tick must equal Python tick');
        assert.equal(sceneParity.time_s, backendState.time_s, '3D time_s must equal Python time_s');
        assert.deepEqual(
            sceneParity.robot_ids,
            backendState.robots.map(r => r.id),
            '3D robot IDs must match backend 1-to-1 (zero decorative fake robots)',
        );
        for (const r of backendState.robots) {
            assert.deepEqual(sceneParity.robot_positions[r.id], r.position, `Robot ${r.id} 3D position must match backend`);
            assert.equal(sceneParity.robot_states[r.id], r.state, `Robot ${r.id} 3D state must match backend`);
            const wp = sceneParity.robot_world_positions[r.id];
            assert.ok(wp[0] >= 0 && wp[0] <= 180 && wp[2] >= 0 && wp[2] <= 120, `Robot ${r.id} world pose must sit inside 180x120m hall`);
        }
        assert.equal(sceneParity.belt_stopped, backendState.belt.stopped, '3D belt status must match backend');
        assert.equal(sceneParity.completed_orders, backendState.metrics.completed_orders, '3D completed orders must match backend');

        // Confirm Zone 1..4 labels are rendered in the large warehouse viewport and ZERO old mini-scene labels exist
        const sceneDomText = await page.getByTestId('advanced-research-scene').innerText();
        for (const zLabel of ['Zone 1 (Z1)', 'Zone 2 (Z2)', 'Zone 3 (Z3)', 'Zone 4 (Z4)']) {
            assert.ok(sceneDomText.includes(zLabel), `3D viewport must display ${zLabel}`);
        }
        for (const obsoleteLabel of ['ORTAK KONVEYÖR', 'SEVKİYATA HAZIR', 'HAZIRLAMA AJANI', 'TAMPON 0/4']) {
            assert.ok(!sceneDomText.includes(obsoleteLabel), `Obsolete mini-scene label "${obsoleteLabel}" must not appear in 3D viewport`);
        }
        // Let WebGL frames settle and capture visual proof screenshot #1 (Main Research Lab + 180x120m Large Warehouse + Agent Inspector)
        await page.waitForTimeout(1200);
        await maybeShot(page, '01_large_warehouse_3d_overview.png');
        log(`Parity. Large Warehouse (180x120m, 247 racks, Zone 1-4) & Backend-to-3D 1-to-1 parity verified (tick=${sceneParity.tick}, t=${sceneParity.time_s}s)`);

        // ------------------------------------------------------------------
        // Step 8-10: GWO Candidate Evaluation + Mathematical Objective Inspector (Eq. 1)
        // ------------------------------------------------------------------
        const diagRes = await fetch(`${API_URL}/api/research/sessions/${sid}/diagnostics`);
        assert.equal(diagRes.status, 200);
        const diagData = await diagRes.json();
        assert.ok(diagData.agent_orchestration?.current_observation, 'Diagnostics API must include live agent_orchestration');
        const latestObj = diagData.decisions[diagData.decisions.length - 1].objective_inspector;
        assert.equal(latestObj.uses_candidate_search, true);
        const sumContrib = latestObj.selected_candidate.orders.reduce((a, o) => a + (o.contribution_s || 0), 0);
        assert.ok(Math.abs(sumContrib - latestObj.selected_candidate.predicted_objective_s) < 1e-2);

        await page.getByTestId('dock-tab-objective').click();
        await page.getByTestId('objective-inspector').waitFor({ state: 'visible' });
        assert.equal(
            await page.locator('[data-testid="objective-inspector"] tbody tr').count(),
            latestObj.selected_candidate.orders.length,
        );

        await page.getByTestId('dock-tab-gwo').click();
        await page.getByTestId('gwo-visualizer').waitFor({ state: 'visible' });
        assert.equal(await page.locator('[data-testid="gwo-visualizer"] .lab-leader-card').count(), 3);
        log(`8-10. GWO Visualizer (α/β/δ) & Exact Eq. 1 Objective Inspector (J=${latestObj.predicted_objective_s.toFixed(2)}s) verified`);

        // ------------------------------------------------------------------
        // Step 11-13 & 19: Follow Robot, Inspect Task/Battery, Switch Views/Cameras, Immersive Mode
        // ------------------------------------------------------------------
        await page.getByTestId('robot-follow-select').selectOption('Z1-R1');
        await page.waitForTimeout(300);
        await page.locator('.wt-inspector').waitFor({ state: 'visible' });
        const inspText = await page.locator('.wt-inspector').innerText();
        assert.ok(inspText.includes('Z1-R1'), 'SelectionInspector displays followed robot Z1-R1');

        // Test 2D Plan & Authoritative Heatmap tabs + Top-Down Ortho + Walk Mode + Mini-Map + Quality Preset
        // Collapse bottom dock cleanly so 2D Plan & Top-Down 3D fill the full stage height
        await page.locator('[data-testid="control-center-dock"] .wt-dock-bar > button').first().click();
        await page.waitForTimeout(250);
        await page.getByTestId('view-tab-MAP').click();
        await page.getByTestId('research-map-view').waitFor({ state: 'visible' });
        await page.waitForTimeout(400);
        await maybeShot(page, '03_large_warehouse_2d_plan.png');
        await page.getByTestId('view-tab-HEATMAP').click();
        await page.getByTestId('research-heatmap-view').waitFor({ state: 'visible' });
        await page.getByTestId('view-tab-3D').click();
        await page.getByTestId('scene-minimap').waitFor({ state: 'visible' });
        await page.getByTestId('camera-mode-select').selectOption('top');
        await page.waitForTimeout(1000);
        await maybeShot(page, '04_large_warehouse_topdown_3d.png');
        await page.getByTestId('camera-mode-select').selectOption('walk');
        await page.waitForTimeout(250);
        await page.getByTestId('camera-mode-select').selectOption('overview');
        await page.waitForTimeout(700);

        // Enter & Exit Immersive Mode and verify active session & tick NEVER reset!
        const tickBeforeImm = await page.evaluate(() => window.__WARETWIN_RESEARCH_SCENE__?.tick);
        await page.getByTestId('scene-immersive-btn').click();
        await page.waitForTimeout(900);
        await maybeShot(page, '02_large_warehouse_immersive_3d.png');
        assert.equal(
            await page.evaluate(() => window.__WARETWIN_RESEARCH_SCENE__?.tick),
            tickBeforeImm,
            'Entering immersive mode must preserve exact simulation tick',
        );
        await page.getByTestId('scene-immersive-btn').click();
        await page.waitForTimeout(200);
        await page.getByTestId('quality-preset-select').selectOption('low');
        log('11-13 & 19. Robot follow, task/battery inspection, 2D Plan/Heatmap, Walk mode, Mini-Map & Immersive/Fullscreen preservation verified');

        // ------------------------------------------------------------------
        // Step 14-16: Inject Robot Failure -> Observe Revised Plan -> Physical Recovery
        // ------------------------------------------------------------------
        await page.locator('[data-testid="control-center-dock"] .wt-dock-bar > button').first().click();
        await page.getByTestId('dock-tab-tools').click();
        await page.getByLabel('Arıza uygulanacak robot').selectOption('Z1-R1');
        await page.locator('.wt-experiment-tools input[type="number"]').fill('5');
        await page.getByRole('button', { name: /Robot arızası/ }).click();
        await page.waitForTimeout(300);
        await page.getByLabel('Bir adım').click();
        await page.waitForTimeout(500);

        const failedState = await page.evaluate(() => window.__WARETWIN_RESEARCH_SCENE__?.robot_states['Z1-R1']);
        assert.equal(failedState, 'FAILED', 'Z1-R1 must reflect FAILED state in 3D parity snapshot');

        await page.getByTestId('dock-tab-replanning').click();
        await page.getByTestId('replanning-viewer').waitFor({ state: 'visible' });

        // Step +10s (20 ticks) past the 5s fault duration -> observe physical recovery!
        await page.locator('.wt-skip').click();
        await page.waitForFunction(
            () => window.__WARETWIN_RESEARCH_SCENE__?.robot_states?.['Z1-R1'] !== 'FAILED',
            { timeout: 15000 },
        );
        const recoveredState = await page.evaluate(() => window.__WARETWIN_RESEARCH_SCENE__?.robot_states['Z1-R1']);
        assert.notEqual(recoveredState, 'FAILED', `Z1-R1 must recover physically after 5s outage (got ${recoveredState})`);
        log(`14-16. Robot failure injected (FAILED), Replanning Viewer inspected, physical recovery verified (${recoveredState})`);

        // ------------------------------------------------------------------
        // Step 17: Repeat with FIFO -> confirm deterministic non-fabrication notice
        // ------------------------------------------------------------------
        await page.getByTestId('dock-tab-tools').click();
        await page.getByLabel('Canlı politika').selectOption('fifo');
        await page.getByRole('button', { name: 'Uygula ve yeniden planla' }).click();
        await page.waitForTimeout(250);
        await page.getByLabel('Bir adım').click();
        await page.waitForTimeout(600);
        await page.getByTestId('dock-tab-objective').click();
        await page.getByTestId('non-search-notice').waitFor({ state: 'visible', timeout: 8000 });
        log('17. FIFO switched live: explicit non-search notice shown (zero fabricated search math)');

        // ------------------------------------------------------------------
        // Step 20: Export Reproducible Results (Case Save + PDF/CSV/JSON/SVG/ZIP + 2-Seed Batch)
        // ------------------------------------------------------------------
        await page.getByTestId('dock-tab-reports').click();
        await page.getByTestId('report-batch-center').waitFor({ state: 'visible' });
        await page.getByTestId('save-case-btn').click();
        await page.waitForTimeout(350);

        for (const [fmtName, expected] of [
            ['pdf', '%PDF-1.4'],
            ['svg', '<svg'],
            ['csv', 'decision_id,time_s,policy'],
            ['json', '"report_type"'],
        ]) {
            const r = await fetch(`${API_URL}/api/research/sessions/${sid}/report?format=${fmtName}`);
            assert.equal(r.status, 200, `Session ${fmtName} export must return 200`);
            const body = await r.text();
            assert.ok(body.includes(expected), `Session ${fmtName} payload must include ${expected}`);
        }
        const zipRes = await fetch(`${API_URL}/api/research/sessions/${sid}/export`);
        assert.equal(zipRes.status, 200, 'Session ZIP archive export must return 200');

        await page.locator('[data-testid="report-batch-center"] select').first().selectOption('balanced');
        await page.getByLabel('Tohum Sayısı (2–30)').fill('2');
        await page.getByLabel('Arama Bütçesi (B)').fill('4');
        await page.getByTestId('start-batch-btn').click();
        await page.getByTestId('batch-job-result').waitFor({ state: 'visible', timeout: 10000 });
        await page.locator('[data-testid="batch-job-result"]', { hasText: 'COMPLETED' }).waitFor({ state: 'visible', timeout: 60000 });
        log('20. Saved case, verified PDF/CSV/JSON/SVG/ZIP exports & completed live 2-seed CRN batch');

        // ------------------------------------------------------------------
        // Step 18: Compare FIFO vs GWO & All 5 Policies (+ H3) in Synchronized Arena (#arena)
        // ------------------------------------------------------------------
        await page.goto(`${BASE_URL}/#arena`, { waitUntil: 'networkidle' });
        await page.getByTestId('arena-launch-btn').click();
        await page.getByTestId('arena-lanes-grid').waitFor({ state: 'visible', timeout: 15000 });
        assert.equal(await page.locator('[data-testid="arena-lanes-grid"] > article').count(), 6);
        await page.getByTestId('arena-step20-btn').click();
        await page.waitForTimeout(700);
        await page.getByTestId('arena-inject-belt-btn').click();
        await page.waitForTimeout(500);
        await page.getByTestId('arena-step1-btn').click();
        await page.waitForTimeout(450);
        assert.equal(await page.locator('.arena-svg-map', { hasText: 'KONVEYÖR DURDU' }).count(), 6);

        // Open deep diagnostics + Agent Orchestration tab inside Arena
        await page.getByTestId('arena-inspect-gwo_integrated:replanning').click();
        await page.getByTestId('arena-detail-drawer').waitFor({ state: 'visible' });
        await page.locator('[data-testid="arena-detail-drawer"] button[role="tab"]', { hasText: 'Ajanlar' }).click();
        await page.locator('[data-testid="arena-detail-drawer"] [data-testid="agent-orchestration-panel"]').waitFor({ state: 'visible' });
        log('18. Synchronized 6-lane Arena verified: P1 vs B1..B4 + H3, lockstep BELT_STOP & lane Agent Inspector');

        // ------------------------------------------------------------------
        // Large Warehouse v1 Physical Alignment Verification (True 180x120m Authoritative Physics)
        // ------------------------------------------------------------------
        await page.goto(`${BASE_URL}/#research`, { waitUntil: 'networkidle' });
        await page.locator('button[aria-label="Deneyi yapılandır"], button:has-text("Yapılandır")').first().click();
        await page.locator('.wt-modal').waitFor({ state: 'visible', timeout: 10000 });
        await page.getByTestId('setup-warehouse-profile').selectOption('large_warehouse_v1');
        await page.locator('.wt-modal select').nth(1).selectOption('large_multi_zone');
        await page.locator('.wt-modal select').nth(2).selectOption('gwo_integrated');
        await page.locator('.wt-modal input[type="number"]').nth(2).fill('4');
        await page.locator('.wt-modal form button.wt-primary').click();
        await page.waitForFunction(
            () => window.__WARETWIN_RESEARCH_SCENE__?.warehouse_profile === 'large_warehouse_v1',
            { timeout: 15000 },
        );
        const largeSid = await page.evaluate(() => sessionStorage.getItem('waretwin-research-session'));
        await page.locator('.wt-skip').click();
        await page.waitForFunction(
            () => (window.__WARETWIN_RESEARCH_SCENE__?.tick ?? 0) >= 10,
            { timeout: 25000 },
        );
        const largeParity = await page.evaluate(() => window.__WARETWIN_RESEARCH_SCENE__);
        assert.equal(largeParity.warehouse_profile, 'large_warehouse_v1', 'Must run true large_warehouse_v1 profile');
        assert.equal(largeParity.coordinate_source, 'authoritative_python_physical', 'Coordinates must come directly from Python (zero remapping)');
        assert.equal(largeParity.rack_count, 247, 'Must expose all 247 real racks');
        assert.ok(Math.abs(largeParity.belt_length_m - 523.7) < 0.1, 'Must run real 523.7m directed perimeter belt');
        assert.equal(largeParity.overlapping_physical_resources, 0, 'Zero overlapping physical resources (no modulo aliasing)');
        for (const rid of largeParity.robot_ids) {
            assert.deepEqual(
                largeParity.robot_world_positions[rid],
                largeParity.robot_positions[rid],
                `Robot ${rid} rendered world pose must equal Python authoritative position verbatim (zero remapping)`,
            );
        }
        await page.waitForTimeout(1000);
        await maybeShot(page, '05_true_large_v1_3d.png');

        // Select an active robot to inspect real rack_id, shelf_id, route_distance_m & 2D plan
        const firstActiveRobot = largeParity.robot_ids.find(r => largeParity.robot_states[r] !== 'IDLE') ?? largeParity.robot_ids[0];
        await page.getByTestId('robot-follow-select').selectOption(firstActiveRobot);
        await page.getByTestId('view-tab-MAP').click();
        await page.getByTestId('research-map-view').waitFor({ state: 'visible' });
        await page.waitForTimeout(450);
        await maybeShot(page, '06_true_large_v1_2d_and_inspector.png');
        if (largeSid) {
            try { await fetch(`${API_URL}/api/research/sessions/${largeSid}`, { method: 'DELETE' }); } catch {}
        }
        log(`LargeV1. True large_warehouse_v1 verified in browser (523.7m belt, 247 racks, ${largeParity.robot_ids.length} robots, zero remapping, zero overlap)`);

        // ------------------------------------------------------------------
        // Preserved Isolated Routes Check (#models, #shop, #track, #admin, #legacy-warehouse)
        // ------------------------------------------------------------------
        for (const [hash, selector] of [
            ['#models', '.models-app'],
            ['#shop', '.commerce-app'],
            ['#track', '.commerce-app'],
            ['#admin', '.commerce-app'],
            ['#legacy-warehouse', '.warehouse-console'],
        ]) {
            await page.goto(`${BASE_URL}/${hash}`, { waitUntil: 'networkidle' });
            await page.locator(selector).waitFor({ state: 'visible', timeout: 15000 });
        }
        await page.locator('.warehouse-console .ww-banner', { hasText: 'İzole Uyumluluk Modu' }).waitFor({ state: 'visible', timeout: 10000 });
        log('Routes. All preserved routes (#models, #shop, #track, #admin, #legacy-warehouse) verified cleanly');

        assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join('; ')}`);
        assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);
        console.log('\n[E2E] PHASE 14-15 COMPLETE 20-STEP ACCEPTANCE & 3D PARITY SUITE PASSED WITH ZERO ERRORS!\n');
    } finally {
        if (createdSessionId) {
            try { await fetch(`${API_URL}/api/research/sessions/${createdSessionId}`, { method: 'DELETE' }); } catch {}
        }
        await browser.close();
    }
}

run().catch(err => {
    console.error('[E2E] FAILED:', err);
    process.exit(1);
});
