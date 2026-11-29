import type {
    BatchExperimentRequest,
    CatalogResponse,
    CommandPayload,
    CreateArena,
    CreateSession,
    SaveCaseRequest,
    SessionFrame,
} from '../../../../packages/contracts/research';
import type {
    ArenaFrame,
    BatchJobData,
    SavedCaseSummary,
    SessionDiagnosticsResponse,
} from '../components/research/diagnosticsTypes';

const env = (import.meta as unknown as {
    env: Record<string, string | undefined>;
}).env;
const configured = env?.VITE_API_URL;
const base = configured ?? (env?.VITE_WS_URL?.replace(/^ws/, 'http').replace(/\/ws$/, '') ?? '');

export const researchUrl = (path: string) => `${base}/api/research${path}`;
export const researchFigureUrl = (filename: string) => researchUrl(`/results/figures/${encodeURIComponent(filename)}`);
export const sessionReportUrl = (sid: string, format: 'json' | 'csv' | 'svg' | 'pdf') =>
    researchUrl(`/sessions/${encodeURIComponent(sid)}/report?format=${format}`);
export const batchReportUrl = (jobId: string, format: 'json' | 'csv' | 'svg' | 'pdf') =>
    researchUrl(`/batch/${encodeURIComponent(jobId)}/report?format=${format}`);

export interface VerifiedResultsResponse {
    available: boolean;
    detail?: string;
    figures: string[];
    analysis?: Record<string, unknown>;
}

export interface LargeWarehouseResultsResponse {
    available: boolean;
    profile: 'large_warehouse_v1';
    detail?: string;
    analysis?: Record<string, unknown>;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(researchUrl(path), { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
    if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: response.statusText }));
        throw new Error(typeof error.detail === 'string' ? error.detail : JSON.stringify(error.detail));
    }
    return response.status === 204 ? (undefined as T) : response.json();
}

export const researchApi = {
    catalog: () => request<CatalogResponse>('/catalog'),
    results: () => request<VerifiedResultsResponse>('/results'),
    resultsLargeV1: () => request<LargeWarehouseResultsResponse>('/results/large_warehouse_v1'),
    create: (body: CreateSession) => request<SessionFrame>('/sessions', { method: 'POST', body: JSON.stringify(body) }),
    state: (id: string) => request<SessionFrame>(`/sessions/${id}`),
    diagnostics: (id: string) => request<SessionDiagnosticsResponse>(`/sessions/${id}/diagnostics`),
    command: (id: string, command: CommandPayload) =>
        request<SessionFrame>(`/sessions/${id}/commands`, {
            method: 'POST',
            body: JSON.stringify({ ...command, command_id: crypto.randomUUID() }),
        }),
    close: (id: string) => request<void>(`/sessions/${id}`, { method: 'DELETE' }),
    saveCase: (id: string, body: SaveCaseRequest) =>
        request<SavedCaseSummary>(`/sessions/${id}/save-case`, { method: 'POST', body: JSON.stringify(body) }),
    cases: () => request<{ cases: SavedCaseSummary[] }>('/cases'),
    // Multi-Model Synchronized Comparison Arena
    createArena: (body: CreateArena) => request<ArenaFrame>('/arenas', { method: 'POST', body: JSON.stringify(body) }),
    arenaState: (aid: string) => request<ArenaFrame>(`/arenas/${aid}`),
    arenaCommand: (aid: string, command: CommandPayload) =>
        request<ArenaFrame>(`/arenas/${aid}/commands`, {
            method: 'POST',
            body: JSON.stringify({ ...command, command_id: crypto.randomUUID() }),
        }),
    arenaLaneDiagnostics: (aid: string, laneKey: string) =>
        request<{
            lane_key: string;
            policy: string;
            interruption_mode: string;
            workload: SessionDiagnosticsResponse['workload'];
            agent_orchestration?: SessionDiagnosticsResponse['agent_orchestration'];
            decisions: SessionDiagnosticsResponse['decisions'];
        }>(
            `/arenas/${aid}/diagnostics/${encodeURIComponent(laneKey)}`,
        ),
    deleteArena: (aid: string) => request<void>(`/arenas/${aid}`, { method: 'DELETE' }),
    // Multi-Seed Batch Experiment Center
    startBatch: (body: BatchExperimentRequest) => request<BatchJobData>('/batch', { method: 'POST', body: JSON.stringify(body) }),
    listBatches: () => request<{ jobs: Partial<BatchJobData>[] }>('/batch'),
    getBatch: (jobId: string) => request<BatchJobData>(`/batch/${jobId}`),
};

/** Reconnect resumes the SAME server session with bounded backoff; it never creates a local simulation. */
export function researchStream(id: string, onFrame: (frame: SessionFrame) => void, onConnection: (online: boolean) => void) {
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let attempt = 0;

    const open = () => {
        if (stopped) return;
        onConnection(false);
        const url = new URL(researchUrl(`/sessions/${id}/stream`), window.location.href);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        socket = new WebSocket(url);
        socket.onopen = () => {
            attempt = 0;
            onConnection(true);
        };
        socket.onmessage = event => {
            try {
                const frame = JSON.parse(event.data);
                if (frame.type === 'SNAPSHOT' && frame.state?.schema_version === '2.0')
                    onFrame(frame);
            } catch {
                onConnection(false);
            }
        };
        socket.onclose = () => {
            onConnection(false);
            if (!stopped) {
                const delay = Math.min(8000, 1000 * Math.pow(2, Math.min(attempt, 3)));
                attempt += 1;
                timer = setTimeout(open, delay);
            }
        };
    };

    timer = setTimeout(open, 0);
    return () => {
        stopped = true;
        clearTimeout(timer);
        if (socket) {
            socket.onclose = null;
            socket.onmessage = null;
            if (socket.readyState === WebSocket.CONNECTING) {
                const pending = socket;
                pending.onopen = () => pending.close();
            } else {
                socket.close();
            }
        }
    };
}
