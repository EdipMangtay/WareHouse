import { create } from 'zustand';
import type { SessionFrame } from '../../../../packages/contracts/research';
import type { Selection, SceneLayers } from '../components/research/presentation';

export type ResearchCameraMode =
    | 'overview'
    | 'top'
    | 'isometric'
    | 'focus'
    | 'follow'
    | 'first'
    | 'walk'
    | 'cinematic';

export type ResearchViewTab = '3D' | 'MAP' | 'HEATMAP';
export type RenderQuality = 'low' | 'medium' | 'high';

export function acceptsFrame(current: SessionFrame | null, next: SessionFrame) {
    return !current || (current.session_id === next.session_id && next.revision >= current.revision);
}

interface PersistedViewPrefs {
    quality: RenderQuality;
    cutaway: boolean;
    exposure: number;
    walkSpeed: number;
    showMiniMap: boolean;
    leftWidth: number;
    rightWidth: number;
    dockHeight: number;
}

const PREFS_KEY = 'waretwin-research-workspace-v1';
const DEFAULT_PREFS: PersistedViewPrefs = {
    quality: 'medium',
    cutaway: true,
    exposure: 1.05,
    walkSpeed: 4.5,
    showMiniMap: true,
    leftWidth: 272,
    rightWidth: 344,
    dockHeight: 350,
};

function loadPrefs(): PersistedViewPrefs {
    try {
        const raw = localStorage.getItem(PREFS_KEY);
        if (!raw) return DEFAULT_PREFS;
        const parsed = JSON.parse(raw) as Partial<PersistedViewPrefs>;
        return {
            quality: parsed.quality === 'low' || parsed.quality === 'medium' || parsed.quality === 'high' ? parsed.quality : DEFAULT_PREFS.quality,
            cutaway: typeof parsed.cutaway === 'boolean' ? parsed.cutaway : DEFAULT_PREFS.cutaway,
            exposure: typeof parsed.exposure === 'number' && parsed.exposure >= 0.7 && parsed.exposure <= 1.6 ? parsed.exposure : DEFAULT_PREFS.exposure,
            walkSpeed: typeof parsed.walkSpeed === 'number' && parsed.walkSpeed >= 1 && parsed.walkSpeed <= 10 ? parsed.walkSpeed : DEFAULT_PREFS.walkSpeed,
            showMiniMap: typeof parsed.showMiniMap === 'boolean' ? parsed.showMiniMap : DEFAULT_PREFS.showMiniMap,
            leftWidth: typeof parsed.leftWidth === 'number' && parsed.leftWidth >= 210 && parsed.leftWidth <= 460 ? parsed.leftWidth : DEFAULT_PREFS.leftWidth,
            rightWidth: typeof parsed.rightWidth === 'number' && parsed.rightWidth >= 260 && parsed.rightWidth <= 520 ? parsed.rightWidth : DEFAULT_PREFS.rightWidth,
            dockHeight: typeof parsed.dockHeight === 'number' && parsed.dockHeight >= 220 && parsed.dockHeight <= 640 ? parsed.dockHeight : DEFAULT_PREFS.dockHeight,
        };
    } catch {
        return DEFAULT_PREFS;
    }
}

function savePrefs(prefs: PersistedViewPrefs) {
    try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
        // Ignore storage quota errors in private browsing.
    }
}

const initialPrefs = loadPrefs();

interface ResearchStore {
    frame: SessionFrame | null;
    connected: boolean;
    selection: Selection | null;
    camera: { mode: ResearchCameraMode; target: Selection | null; revision: number };
    viewTab: ResearchViewTab;
    layers: SceneLayers;
    quality: RenderQuality;
    cutaway: boolean;
    exposure: number;
    walkSpeed: number;
    showMiniMap: boolean;
    immersive: boolean;
    leftWidth: number;
    rightWidth: number;
    dockHeight: number;
    walkPose: { x: number; z: number; yaw: number } | null;
    lastReceivedAt: number | null;
    apply: (frame: SessionFrame) => void;
    replace: (frame: SessionFrame) => void;
    setConnected: (connected: boolean) => void;
    selectOrder: (id: string | null) => void;
    selectRobot: (id: string | null) => void;
    select: (selection: Selection | null) => void;
    focus: (target: Selection | null, mode?: ResearchCameraMode) => void;
    setCameraMode: (mode: ResearchCameraMode) => void;
    setViewTab: (tab: ResearchViewTab) => void;
    setLayer: (key: keyof SceneLayers, value: boolean) => void;
    setQuality: (q: RenderQuality) => void;
    setCutaway: (v: boolean) => void;
    setExposure: (v: number) => void;
    setWalkSpeed: (v: number) => void;
    setShowMiniMap: (v: boolean) => void;
    setImmersive: (v: boolean) => void;
    setWalkPose: (pose: { x: number; z: number; yaw: number } | null) => void;
    setLayoutSizes: (patch: Partial<Pick<PersistedViewPrefs, 'leftWidth' | 'rightWidth' | 'dockHeight'>>) => void;
}

export const useResearch = create<ResearchStore>((set, get) => {
    const persist = () => {
        const s = get();
        savePrefs({
            quality: s.quality,
            cutaway: s.cutaway,
            exposure: s.exposure,
            walkSpeed: s.walkSpeed,
            showMiniMap: s.showMiniMap,
            leftWidth: s.leftWidth,
            rightWidth: s.rightWidth,
            dockHeight: s.dockHeight,
        });
    };

    return {
        frame: null,
        connected: false,
        selection: null,
        lastReceivedAt: null,
        camera: { mode: 'overview', target: null, revision: 0 },
        viewTab: '3D',
        layers: { labels: true, racks: true, gaps: false, reservations: true },
        quality: initialPrefs.quality,
        cutaway: initialPrefs.cutaway,
        exposure: initialPrefs.exposure,
        walkSpeed: initialPrefs.walkSpeed,
        showMiniMap: initialPrefs.showMiniMap,
        immersive: false,
        leftWidth: initialPrefs.leftWidth,
        rightWidth: initialPrefs.rightWidth,
        dockHeight: initialPrefs.dockHeight,
        walkPose: null,
        apply: next =>
            set(s =>
                acceptsFrame(s.frame, next)
                    ? {
                          frame: next,
                          lastReceivedAt: Date.now(),
                          ...(s.frame?.generation !== next.generation ? { selection: null } : {}),
                      }
                    : {},
            ),
        replace: frame =>
            set(s => ({
                frame,
                selection: null,
                connected: false,
                lastReceivedAt: Date.now(),
                camera: { mode: 'overview', target: null, revision: s.camera.revision + 1 },
            })),
        setConnected: connected => set({ connected }),
        select: selection => set({ selection }),
        selectOrder: id => set({ selection: id ? { kind: 'order', id } : null }),
        selectRobot: id => set({ selection: id ? { kind: 'robot', id } : null }),
        focus: (target, mode = 'focus') =>
            set(s => ({ camera: { target, mode, revision: s.camera.revision + 1 } })),
        setCameraMode: mode =>
            set(s => ({
                camera: {
                    target: mode === 'follow' || mode === 'first' ? s.selection ?? s.camera.target : s.camera.target,
                    mode,
                    revision: s.camera.revision + 1,
                },
            })),
        setViewTab: viewTab => set({ viewTab }),
        setLayer: (key, value) => set(s => ({ layers: { ...s.layers, [key]: value } })),
        setQuality: quality => {
            set({ quality });
            persist();
        },
        setCutaway: cutaway => {
            set({ cutaway });
            persist();
        },
        setExposure: exposure => {
            set({ exposure });
            persist();
        },
        setWalkSpeed: walkSpeed => {
            set({ walkSpeed });
            persist();
        },
        setShowMiniMap: showMiniMap => {
            set({ showMiniMap });
            persist();
        },
        setImmersive: immersive => set({ immersive }),
        setWalkPose: walkPose => set({ walkPose }),
        setLayoutSizes: patch => {
            set(patch);
            persist();
        },
    };
});
