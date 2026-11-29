/**
 * Professional 3D Research Camera Rig, First-Person Walk Controller, Robot Follow (1st/3rd),
 * Collision Clamping (clampCameraBoom), Exposure, Post-Processing & Live Perf Counter.
 *
 * Strictly visual — never mutates operational simulation state or ticks.
 */
import { useContext, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, OrthographicCamera } from '@react-three/drei';
import { EffectComposer, EffectComposerContext, Bloom, N8AO, SMAA, ToneMapping } from '@react-three/postprocessing';
import type { OrbitControls as OrbitImpl } from 'three-stdlib';
import * as THREE from 'three';
import type { ResearchSnapshot } from '../../../../../../packages/contracts/research';
import { useResearch, type RenderQuality } from '../../../state/research';
import { clampCameraBoom, type Point3 } from '../../scene/cameraCollision';
import { clearWalkInput, EYE_HEIGHT, walkDisplacement, walkInput } from '../../scene/walking';
import { clampResearchWalkPoint, type AdaptedResearchWarehouse } from './researchWarehouseAdapter';
import { focusPoint, type Point } from './layout';

export interface ResearchRenderStats {
    fps: number;
    calls: number;
    triangles: number;
}

/** Three r169 DepthTexture aliasing guard (reused from Scene3D.tsx). */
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
                <N8AO aoRadius={0.7} intensity={1.25} distanceFalloff={0.6} />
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
                <N8AO halfRes aoRadius={0.6} intensity={1.0} distanceFalloff={0.6} />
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
    adapted,
    reduced,
}: {
    state: ResearchSnapshot;
    adapted: AdaptedResearchWarehouse;
    reduced: boolean;
}) {
    const controls = useRef<OrbitImpl>(null!);
    const request = useResearch(s => s.camera);
    const walkSpeed = useResearch(s => s.walkSpeed);
    const { camera, size, gl } = useThree();

    const transition = useRef(false);
    const dragging = useRef(false);
    const goal = useRef(new THREE.Vector3());
    const target = useRef(new THREE.Vector3());
    const offset = useRef(new THREE.Vector3());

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
    const diag = Math.hypot(adapted.hall.width, adapted.hall.depth);

    // Initialize camera goal on camera mode/target request changes (never reset on sim ticks!)
    useEffect(() => {
        if (isWalk) {
            const prev = useResearch.getState().walkPose;
            const startX = prev?.x ?? state.config.belt_length_m * 0.45;
            const startZ = prev?.z ?? 5.5;
            const safe = clampResearchWalkPoint([startX, startZ], [0, 0], adapted);
            camera.position.set(safe[0], EYE_HEIGHT, safe[1]);
            yaw.current = prev?.yaw ?? 0;
            pitch.current = -0.04;
            useResearch.getState().setWalkPose({ x: safe[0], z: safe[1], yaw: yaw.current });
            transition.current = false;
            return;
        }

        const point = focusPoint(request.target, state);
        const aspect = size.width / Math.max(1, size.height);
        const span = Math.max(adapted.hall.width, adapted.hall.depth) + 6;
        const fit = Math.max(1, 1.45 / aspect);
        target.current.set(...point);

        if (mode === 'overview' || mode === 'cinematic') {
            offset.current.set(span * 0.14 * fit, span * 0.56 * fit, span * 0.62 * fit);
        } else if (mode === 'top') {
            offset.current.set(0, span * 0.85 * fit, 0.01);
        } else if (mode === 'isometric') {
            offset.current.set(span * 0.52, span * 0.58, span * 0.52);
        } else if (request.target?.kind === 'belt' || request.target?.kind === 'order') {
            offset.current.set(4, span * 0.4 * fit, span * 0.38 * fit);
        } else {
            offset.current.set(5.5, request.target?.kind === 'zone' ? 13 : 9, request.target?.kind === 'zone' ? 13 : 10);
        }
        goal.current.copy(target.current).add(offset.current);

        if (camera instanceof THREE.OrthographicCamera) {
            const dist = offset.current.length();
            camera.zoom = Math.max(4, size.height / (dist * 1.15));
            camera.updateProjectionMatrix();
        }
        transition.current = true;
        dragging.current = false;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [request.revision, mode, size.width, size.height, isOrtho]);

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
            const spd = walkSpeed * (isDown('ShiftLeft', 'ShiftRight') ? 1.9 : 1);
            const delta = walkDisplacement(fwd, right, yaw.current, spd * stepDt);
            const next = clampResearchWalkPoint([camera.position.x, camera.position.z], delta, adapted);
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

        // Robot 1st-Person & 3rd-Person Follow with cameraCollision clamping!
        if (isFollow) {
            const sel = useResearch.getState().selection;
            const targetRobotId = request.target?.kind === 'robot'
                ? request.target.id
                : sel?.kind === 'robot'
                    ? sel.id
                    : state.robots[0]?.id;
            const robot = state.robots.find(r => r.id === targetRobotId);
            if (robot) {
                const [rx, , rz] = robot.position;
                const headingZ = robot.state === 'MOVING_TO_PICK' || robot.state === 'PICKING' ? -1 : 1;
                const anchor: Point3 = [rx, 1.55, rz];
                const k = reduced ? 1 : 1 - Math.exp(-stepDt * 6.5);
                if (mode === 'first') {
                    const desiredEye = new THREE.Vector3(rx, 1.88, rz + headingZ * 0.42);
                    const desiredAim = new THREE.Vector3(rx, 1.68, rz + headingZ * 6.5);
                    camera.position.lerp(desiredEye, k);
                    if (orbit) orbit.target.lerp(desiredAim, k);
                    camera.lookAt(orbit ? orbit.target : desiredAim);
                } else {
                    const desiredBoom: Point3 = [rx + 3.6, 3.6, rz - headingZ * 4.4];
                    const clamped = clampCameraBoom(anchor, desiredBoom, adapted.obstacles);
                    const desiredEye = new THREE.Vector3(...clamped);
                    const desiredAim = new THREE.Vector3(rx, 1.25, rz + headingZ * 0.8);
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
            if (camera.position.distanceTo(goal.current) < 0.04 && orbit.target.distanceTo(target.current) < 0.04) {
                transition.current = false;
            }
        }

        // Keep orbit camera comfortably above floor & inside site bounds
        const p = camera.position.toArray() as Point;
        if (!isOrtho) {
            camera.position.y = Math.max(1.5, p[1]);
        }
        orbit.target.y = Math.max(0, orbit.target.y);
        orbit.target.x = THREE.MathUtils.clamp(orbit.target.x, adapted.hall.x0, adapted.hall.x1);
        orbit.target.z = THREE.MathUtils.clamp(orbit.target.z, adapted.hall.z0, adapted.hall.z1);
        orbit.update();
    });

    const orbitEnabled = !isWalk && !isFollow;

    return (
        <>
            {isOrtho && (
                <OrthographicCamera
                    makeDefault
                    position={[adapted.hall.cx, diag * 0.85, adapted.hall.cz + (mode === 'isometric' ? diag * 0.5 : 0.01)]}
                    near={0.1}
                    far={diag * 5}
                />
            )}
            <OrbitControls
                ref={controls}
                makeDefault
                enabled={orbitEnabled}
                enableRotate={!isOrtho}
                minDistance={4}
                maxDistance={Math.max(180, diag * 2.5)}
                maxPolarAngle={mode === 'top' ? 0.001 : Math.PI / 2 - 0.06}
                minPolarAngle={0.0001}
                enableDamping={!reduced}
                dampingFactor={0.12}
                zoomSpeed={0.8}
                rotateSpeed={0.58}
                panSpeed={0.75}
                autoRotate={mode === 'cinematic' && !reduced}
                autoRotateSpeed={0.35}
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
