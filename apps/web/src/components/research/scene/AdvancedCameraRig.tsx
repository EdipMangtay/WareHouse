/**
 * Unified Large-Warehouse 3D Research Camera Rig, Collision-Aware First-Person Walk
 * Controller, 1st/3rd-Person Robot Follow (clampCameraBoom), Exposure, Post-Processing
 * & Live Perf Counter.
 *
 * Tightly frames the REAL 180 x 120 x 14 m industrial warehouse so the depot fills the
 * viewport without excessive empty margin. Strictly visual — never mutates simulation state.
 */
import { useContext, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, OrthographicCamera } from '@react-three/drei';
import { EffectComposer, EffectComposerContext, Bloom, N8AO, SMAA, ToneMapping } from '@react-three/postprocessing';
import type { OrbitControls as OrbitImpl } from 'three-stdlib';
import * as THREE from 'three';
import type { ResearchSnapshot } from '../../../../../../packages/contracts/research';
import { layout } from '../../../state/store';
import { useResearch, type RenderQuality } from '../../../state/research';
import { buildNavGrid } from '../../../layout/navgrid';
import { cameraObstacles, clampCameraBoom, type Point3 } from '../../scene/cameraCollision';
import {
    clearWalkInput,
    EYE_HEIGHT,
    moveWalkPoint,
    nearestWalkPoint,
    walkDisplacement,
    walkInput,
} from '../../scene/walking';
import {
    LARGE_DEPTH,
    LARGE_HEIGHT,
    LARGE_SITE,
    LARGE_WIDTH,
    largeFocusPoint,
    mapRobotToLargeWarehouse,
} from './researchWarehouseAdapter';

const DIAGONAL = Math.hypot(LARGE_SITE.width, LARGE_SITE.depth);

export interface ResearchRenderStats {
    fps: number;
    calls: number;
    triangles: number;
}

/** Computes a tight perspective camera position so the 180x120m warehouse fills the viewport cleanly. */
function computeLargeOverviewEye(aspect: number, fovDeg = 40): THREE.Vector3 {
    const dir = new THREE.Vector3(0.32, 0.88, 0.94).normalize();
    const right = new THREE.Vector3(dir.z, 0, -dir.x).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right).normalize();
    const tanV = Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
    const tanH = tanV * Math.max(0.5, aspect || 1.6);
    let dist = 80;
    const hw = LARGE_WIDTH / 2;
    const hd = LARGE_DEPTH / 2;
    for (const x of [-hw, hw]) {
        for (const z of [-hd, hd]) {
            for (const y of [0, LARGE_HEIGHT]) {
                const p = new THREE.Vector3(x, y, z);
                dist = Math.max(
                    dist,
                    p.dot(dir) + Math.max(Math.abs(p.dot(right)) / tanH, Math.abs(p.dot(up)) / tanV),
                );
            }
        }
    }
    return new THREE.Vector3(LARGE_WIDTH / 2, 1.5, LARGE_DEPTH / 2).addScaledVector(dir, dist * 0.83);
}

/** Three r169 DepthTexture aliasing guard (shared with Scene3D.tsx). */
function IndependentDepthSources() {
    const { composer } = useContext(EffectComposerContext);
    useFrame(() => {
        const sources = new Set<THREE.Source>();
        const textures = new Set<THREE.Texture>(
            [
                composer.inputBuffer.depthTexture,
                composer.outputBuffer.depthTexture,
                ...composer.passes.map(pass => pass.getDepthTexture()),
            ].filter((t): t is THREE.Texture => !!t),
        );
        for (const texture of textures) {
            if (sources.has(texture.source)) {
                texture.source = new THREE.Source({ ...texture.image });
                texture.needsUpdate = true;
            }
            sources.add(texture.source);
        }
    });
    return null;
}

export function ResearchPostProcessing({ quality }: { quality: RenderQuality }) {
    if (quality === 'high') {
        return (
            <EffectComposer multisampling={0}>
                <IndependentDepthSources />
                <N8AO aoRadius={0.75} intensity={1.3} distanceFalloff={0.6} />
                <Bloom luminanceThreshold={1.2} intensity={0.12} mipmapBlur />
                <ToneMapping />
                <SMAA />
            </EffectComposer>
        );
    }
    if (quality === 'medium') {
        return (
            <EffectComposer multisampling={0}>
                <IndependentDepthSources />
                <N8AO halfRes aoRadius={0.65} intensity={1.05} distanceFalloff={0.6} />
                <ToneMapping />
                <SMAA />
            </EffectComposer>
        );
    }
    return null;
}

export function ResearchPerfCounter({ onStats }: { onStats: (s: ResearchRenderStats) => void }) {
    const acc = useRef({ t: 0, n: 0, calls: 0, triangles: 0 });
    const gl = useThree(s => s.gl);
    useEffect(() => {
        gl.info.autoReset = false;
        return () => {
            gl.info.autoReset = true;
        };
    }, [gl]);
    useFrame((_, dt) => {
        acc.current.t += dt;
        acc.current.n += 1;
        acc.current.calls += gl.info.render.calls;
        acc.current.triangles += gl.info.render.triangles;
        gl.info.reset();
        if (acc.current.t >= 1) {
            const a = acc.current;
            onStats({
                fps: Math.round(a.n / a.t),
                calls: Math.round(a.calls / a.n),
                triangles: Math.round(a.triangles / a.n),
            });
            acc.current = { t: 0, n: 0, calls: 0, triangles: 0 };
        }
    });
    return null;
}

export function ResearchExposureSync() {
    const gl = useThree(s => s.gl);
    const exposure = useResearch(s => s.exposure);
    useEffect(() => {
        gl.toneMappingExposure = exposure;
    }, [gl, exposure]);
    return null;
}

export function AdvancedCameraRig({
    state,
    reduced,
}: {
    state: ResearchSnapshot;
    reduced: boolean;
}) {
    const controls = useRef<OrbitImpl>(null!);
    const request = useResearch(s => s.camera);
    const walkSpeed = useResearch(s => s.walkSpeed);
    const { camera, size, gl } = useThree();

    const navGrid = useMemo(() => buildNavGrid(layout, 1), []);
    const obstacles = useMemo(() => cameraObstacles(layout, false), []);

    const transition = useRef(false);
    const dragging = useRef(false);
    const initialSnap = useRef(false);
    const goal = useRef(new THREE.Vector3());
    const target = useRef(new THREE.Vector3(LARGE_WIDTH / 2, 1.5, LARGE_DEPTH / 2));

    // First-person walk state
    const keys = useRef(new Set<string>());
    const yaw = useRef(0);
    const pitch = useRef(-0.04);
    const walkElapsed = useRef(0);
    const lookDir = useMemo(() => new THREE.Vector3(), []);

    const mode = request.mode;
    const isOrtho = mode === 'top' || mode === 'isometric';
    const isWalk = mode === 'walk';
    const isFollow = mode === 'follow' || mode === 'first';

    // Frame the full 180x120m warehouse tightly on camera mode/target changes (never reset on sim ticks)
    useEffect(() => {
        if (isWalk) {
            const prev = useResearch.getState().walkPose;
            const start: [number, number] = [prev?.x ?? LARGE_WIDTH / 2, prev?.z ?? 57.0];
            const safe = nearestWalkPoint(navGrid, start) ?? [90, 57];
            camera.position.set(safe[0], EYE_HEIGHT, safe[1]);
            yaw.current = prev?.yaw ?? 0;
            pitch.current = -0.04;
            useResearch.getState().setWalkPose({ x: safe[0], z: safe[1], yaw: yaw.current });
            transition.current = false;
            return;
        }

        const aspect = size.width / Math.max(1, size.height);
        const point = largeFocusPoint(request.target, state);

        if (mode === 'overview' || mode === 'cinematic') {
            target.current.set(LARGE_WIDTH / 2, 1.5, LARGE_DEPTH / 2);
            goal.current.copy(computeLargeOverviewEye(aspect, 40));
            if (!initialSnap.current && !isOrtho) {
                initialSnap.current = true;
                camera.position.copy(goal.current);
                if (controls.current) {
                    controls.current.target.copy(target.current);
                    controls.current.update();
                } else {
                    camera.lookAt(target.current);
                }
                transition.current = false;
                return;
            }
        } else if (mode === 'top') {
            target.current.set(LARGE_WIDTH / 2, 0, LARGE_DEPTH / 2);
            goal.current.set(LARGE_WIDTH / 2, DIAGONAL * 1.15, LARGE_DEPTH / 2 + 0.01);
            if (camera instanceof THREE.OrthographicCamera) {
                camera.zoom = Math.min(
                    size.width / (LARGE_SITE.width * 1.04),
                    size.height / (LARGE_SITE.depth * 1.04),
                );
                camera.updateProjectionMatrix();
            }
        } else if (mode === 'isometric') {
            target.current.set(LARGE_WIDTH / 2, 2, LARGE_DEPTH / 2);
            goal.current.set(LARGE_WIDTH / 2 + 150, 170, LARGE_DEPTH / 2 + 150);
            if (camera instanceof THREE.OrthographicCamera) {
                camera.zoom = Math.min(size.width / (DIAGONAL * 1.02), size.height / (DIAGONAL * 0.72));
                camera.updateProjectionMatrix();
            }
        } else {
            // Focus on Zone 1..4, Robot, Carrier, Belt, Consolidation, Packing, Dispatch, or Order
            target.current.set(point[0], 1.5, point[2]);
            if (request.target?.kind === 'zone') {
                goal.current.set(point[0] + 18, 46, point[2] + 44);
            } else if (request.target?.kind === 'robot' || request.target?.kind === 'carrier') {
                goal.current.set(point[0] + 9, 10, point[2] + 12);
            } else if (request.target?.kind === 'packing' || request.target?.kind === 'consolidation' || request.target?.kind === 'dispatch') {
                goal.current.set(point[0] + 14, 24, point[2] + 28);
            } else {
                goal.current.copy(computeLargeOverviewEye(aspect, 40));
            }
        }

        transition.current = true;
        dragging.current = false;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [request.revision, mode, size.width, size.height, isOrtho, camera]);

    // First-person Walk input handlers
    useEffect(() => {
        if (!isWalk) return;
        const canvas = gl.domElement;
        const keySet = keys.current;
        const moveKeys = new Set([
            'KeyW', 'KeyA', 'KeyS', 'KeyD',
            'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
            'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight',
        ]);
        let pointerId: number | null = null;
        let lastX = 0;
        let lastY = 0;
        const clear = () => {
            keySet.clear();
            clearWalkInput();
            pointerId = null;
        };
        const down = (e: KeyboardEvent) => {
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
            if (moveKeys.has(e.code)) {
                e.preventDefault();
                keySet.add(e.code);
            }
        };
        const up = (e: KeyboardEvent) => keySet.delete(e.code);
        const turn = (dx: number, dy: number) => {
            yaw.current += dx * 0.0024;
            yaw.current = Math.atan2(Math.sin(yaw.current), Math.cos(yaw.current));
            pitch.current = THREE.MathUtils.clamp(pitch.current - dy * 0.0024, -1.15, 1.15);
        };
        const pDown = (e: PointerEvent) => {
            if (e.button !== 0) return;
            pointerId = e.pointerId;
            lastX = e.clientX;
            lastY = e.clientY;
            canvas.setPointerCapture(e.pointerId);
        };
        const pMove = (e: PointerEvent) => {
            if (pointerId !== e.pointerId) return;
            turn(e.clientX - lastX, e.clientY - lastY);
            lastX = e.clientX;
            lastY = e.clientY;
        };
        const pUp = () => { pointerId = null; };
        canvas.addEventListener('pointerdown', pDown);
        canvas.addEventListener('pointermove', pMove);
        canvas.addEventListener('pointerup', pUp);
        canvas.addEventListener('pointercancel', pUp);
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        window.addEventListener('blur', clear);
        return () => {
            clear();
            canvas.removeEventListener('pointerdown', pDown);
            canvas.removeEventListener('pointermove', pMove);
            canvas.removeEventListener('pointerup', pUp);
            canvas.removeEventListener('pointercancel', pUp);
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
            window.removeEventListener('blur', clear);
        };
    }, [isWalk, gl]);

    useFrame((_, dt) => {
        const stepDt = Math.min(dt, 0.08);
        const orbit = controls.current;

        if (isWalk && camera instanceof THREE.PerspectiveCamera) {
            const k = keys.current;
            const held = walkInput.held;
            const isDown = (...codes: string[]) => codes.some(code => k.has(code));
            const fwd = Number(isDown('KeyW', 'ArrowUp') || held.has('forward')) - Number(isDown('KeyS', 'ArrowDown') || held.has('back'));
            const right = Number(isDown('KeyD', 'ArrowRight') || held.has('right')) - Number(isDown('KeyA', 'ArrowLeft') || held.has('left'));
            yaw.current += (Number(isDown('KeyE') || held.has('turnRight')) - Number(isDown('KeyQ') || held.has('turnLeft'))) * stepDt * 1.45;
            const spd = walkSpeed * (isDown('ShiftLeft', 'ShiftRight') ? 2.2 : 1);
            const delta = walkDisplacement(fwd, right, yaw.current, spd * stepDt);
            const next = moveWalkPoint(navGrid, [camera.position.x, camera.position.z], delta);
            camera.position.set(next[0], EYE_HEIGHT, next[1]);
            lookDir.set(
                Math.sin(yaw.current) * Math.cos(pitch.current),
                Math.sin(pitch.current),
                -Math.cos(yaw.current) * Math.cos(pitch.current),
            );
            camera.lookAt(camera.position.x + lookDir.x, camera.position.y + lookDir.y, camera.position.z + lookDir.z);
            walkElapsed.current += stepDt;
            if (walkElapsed.current >= 0.1) {
                walkElapsed.current = 0;
                useResearch.getState().setWalkPose({ x: next[0], z: next[1], yaw: yaw.current });
            }
            return;
        }

        // 1st-Person & 3rd-Person Robot Follow on the REAL 180x120m warehouse with rack/wall collision clamping
        if (isFollow) {
            const sel = useResearch.getState().selection;
            const targetRobotId =
                request.target?.kind === 'robot'
                    ? request.target.id
                    : sel?.kind === 'robot'
                        ? sel.id
                        : state.robots[0]?.id;
            const robot = state.robots.find(r => r.id === targetRobotId);
            if (robot) {
                const { position: [rx, , rz], heading } = mapRobotToLargeWarehouse(robot, state);
                const dirX = Math.cos(heading);
                const dirZ = Math.sin(heading);
                const anchor: Point3 = [rx, 1.55, rz];
                const k = reduced ? 1 : 1 - Math.exp(-stepDt * 6.5);
                if (mode === 'first') {
                    const desiredEye = new THREE.Vector3(rx + dirX * 0.45, 1.9, rz + dirZ * 0.45);
                    const desiredAim = new THREE.Vector3(rx + dirX * 8.0, 1.72, rz + dirZ * 8.0);
                    camera.position.lerp(desiredEye, k);
                    if (orbit) orbit.target.lerp(desiredAim, k);
                    camera.lookAt(orbit ? orbit.target : desiredAim);
                } else {
                    const desiredBoom: Point3 = [rx - dirX * 5.2 + 1.4, 3.8, rz - dirZ * 5.2 + 2.2];
                    const clamped = clampCameraBoom(anchor, desiredBoom, obstacles);
                    const desiredEye = new THREE.Vector3(...clamped);
                    const desiredAim = new THREE.Vector3(rx + dirX * 1.4, 1.35, rz + dirZ * 1.4);
                    camera.position.lerp(desiredEye, k);
                    if (orbit) orbit.target.lerp(desiredAim, k);
                    camera.lookAt(orbit ? orbit.target : desiredAim);
                }
                return;
            }
        }

        if (!orbit) return;
        orbit.autoRotate = mode === 'cinematic' && !reduced && !dragging.current && !transition.current;

        if (transition.current && !dragging.current) {
            const k = reduced ? 1 : 1 - Math.exp(-stepDt * 6);
            camera.position.lerp(goal.current, k);
            orbit.target.lerp(target.current, k);
            if (camera.position.distanceTo(goal.current) < 0.08 && orbit.target.distanceTo(target.current) < 0.08) {
                transition.current = false;
            }
        }

        if (!isOrtho) {
            camera.position.y = Math.max(1.8, camera.position.y);
        }
        orbit.target.y = Math.max(0, orbit.target.y);
        orbit.target.x = THREE.MathUtils.clamp(orbit.target.x, LARGE_SITE.x0, LARGE_SITE.x1);
        orbit.target.z = THREE.MathUtils.clamp(orbit.target.z, LARGE_SITE.z0, LARGE_SITE.z1);
        orbit.update();
    });

    const orbitEnabled = !isWalk && !isFollow;
    const orthoZoom =
        mode === 'isometric'
            ? Math.min(size.width / (DIAGONAL * 1.02), size.height / (DIAGONAL * 0.72))
            : Math.min(size.width / (LARGE_SITE.width * 1.04), size.height / (LARGE_SITE.depth * 1.04));

    return (
        <>
            {isOrtho && (
                <OrthographicCamera
                    makeDefault
                    position={[LARGE_WIDTH / 2, DIAGONAL * 1.15, LARGE_DEPTH / 2 + (mode === 'isometric' ? 150 : 0.01)]}
                    zoom={orthoZoom}
                    near={0.1}
                    far={DIAGONAL * 5}
                />
            )}
            <OrbitControls
                ref={controls}
                makeDefault
                enabled={orbitEnabled}
                enableRotate={!isOrtho}
                minDistance={5}
                maxDistance={DIAGONAL * 2.2}
                maxPolarAngle={mode === 'top' ? 0.001 : Math.PI / 2 - 0.05}
                minPolarAngle={0.0001}
                enableDamping={!reduced}
                dampingFactor={0.12}
                zoomSpeed={0.85}
                rotateSpeed={0.6}
                panSpeed={0.8}
                autoRotate={mode === 'cinematic' && !reduced}
                autoRotateSpeed={0.25}
                onStart={() => {
                    dragging.current = true;
                    transition.current = false;
                    if (useResearch.getState().camera.mode === 'cinematic') {
                        useResearch.getState().setCameraMode('overview');
                    }
                }}
                onEnd={() => {
                    dragging.current = false;
                }}
            />
        </>
    );
}
