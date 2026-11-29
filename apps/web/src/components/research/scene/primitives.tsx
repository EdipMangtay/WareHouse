import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { useResearch } from '../../../state/research';
import type { Selection } from '../presentation';
import type { Point3 as Point } from './researchWarehouseAdapter';
import { palette } from './theme';

export const box = new THREE.BoxGeometry(1, 1, 1);
export const unitPlane = new THREE.PlaneGeometry(1, 1);
export const arrowCone = new THREE.ConeGeometry(0.22, 0.45, 3);
export const mergeRing = new THREE.RingGeometry(0.32, 0.42, 20);
export const slotRing = new THREE.RingGeometry(0.28, 0.32, 20);
export const shelfRing = new THREE.RingGeometry(0.35, 0.44, 24);
export const robotRingNormal = new THREE.RingGeometry(0.57, 0.65, 24);
export const robotRingSelected = new THREE.RingGeometry(0.72, 0.85, 24);

const materials = new Map<string, THREE.MeshStandardMaterial>();
export function material(color: string) {
    let mat = materials.get(color);
    if (!mat) {
        mat = new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.15 });
        materials.set(color, mat);
    }
    return mat;
}

const basicMaterials = new Map<string, THREE.MeshBasicMaterial>();
export function basicMaterial(color: string) {
    let mat = basicMaterials.get(color);
    if (!mat) {
        mat = new THREE.MeshBasicMaterial({ color });
        basicMaterials.set(color, mat);
    }
    return mat;
}

export const Block = memo(function Block({
    at,
    size,
    color = palette.steel,
    shadow = true,
}: {
    at: Point;
    size: Point;
    color?: string;
    shadow?: boolean;
}) {
    return (
        <mesh
            geometry={box}
            material={material(color)}
            dispose={null}
            position={at}
            scale={size}
            castShadow={shadow}
            receiveShadow
        />
    );
});

export const Selectable = memo(function Selectable({
    target,
    children,
}: {
    target: Selection;
    children: React.ReactNode;
}) {
    const [hovered, hover] = useState(false);
    return (
        <group
            onClick={(e: ThreeEvent<MouseEvent>) => {
                e.stopPropagation();
                useResearch.getState().select(target);
            }}
            onPointerOver={e => {
                e.stopPropagation();
                hover(true);
            }}
            onPointerOut={() => hover(false)}
        >
            {children}
            {hovered && (
                <Html center position={[0, 3, 0]} style={{ pointerEvents: 'none' }} zIndexRange={[15, 0]}>
                    <span className="wt-hover-label">{target.id} · incele</span>
                </Html>
            )}
        </group>
    );
});

export const SceneLabel = memo(function SceneLabel({
    at,
    children,
    target,
    active = false,
}: {
    at: Point;
    children: React.ReactNode;
    target?: Selection;
    active?: boolean;
}) {
    return (
        <Html position={at} center zIndexRange={[20, 0]}>
            <button
                className={`wt-scene-label ${active ? 'active' : ''}`}
                onClick={e => {
                    e.stopPropagation();
                    if (target) useResearch.getState().select(target);
                }}
            >
                {children}
            </button>
        </Html>
    );
});

export const FloorText = memo(function FloorText({
    text,
    at,
    width = 5,
    color = palette.steel,
}: {
    text: string;
    at: Point;
    width?: number;
    color?: string;
}) {
    const texture = useMemo(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 768;
        canvas.height = 128;
        const ctx = canvas.getContext('2d')!;
        ctx.font = '600 50px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = color;
        ctx.fillText(text, 384, 64);
        const t = new THREE.CanvasTexture(canvas);
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
    }, [text, color]);
    useEffect(() => () => texture.dispose(), [texture]);
    return (
        <mesh geometry={unitPlane} dispose={null} position={at} rotation-x={-Math.PI / 2} scale={[width, width / 6, 1]}>
            <meshBasicMaterial map={texture} transparent depthWrite={false} />
        </mesh>
    );
});

export const FloorArrow = memo(function FloorArrow({
    at,
    rotation = 0,
    color = palette.line,
}: {
    at: Point;
    rotation?: number;
    color?: string;
}) {
    return (
        <group position={at} rotation-y={rotation}>
            <Block at={[0, 0, 0]} size={[1, 0.02, 0.1]} color={color} shadow={false} />
            <mesh geometry={arrowCone} material={basicMaterial(color)} dispose={null} position={[0.55, 0, 0]} rotation-z={-Math.PI / 2} />
        </group>
    );
});

export const InstancedBlocks = memo(function InstancedBlocks({
    positions,
    size,
    color,
}: {
    positions: Point[];
    size: Point;
    color: string;
}) {
    const ref = useRef<THREE.InstancedMesh>(null!);
    useEffect(() => {
        const mesh = ref.current;
        if (!mesh) return;
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        const pos = new THREE.Vector3();
        const scale = new THREE.Vector3(size[0], size[1], size[2]);
        for (let i = 0; i < positions.length; i++) {
            const p = positions[i];
            pos.set(p[0], p[1], p[2]);
            mesh.setMatrixAt(i, m.compose(pos, q, scale));
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
    }, [positions, size]);
    return <instancedMesh ref={ref} args={[box, material(color), positions.length]} dispose={null} receiveShadow />;
});
