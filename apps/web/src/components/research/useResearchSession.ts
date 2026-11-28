import { useEffect, useState } from 'react';
import type { CommandPayload, CreateSession, InterruptionModeDescriptor, PolicyDescriptor, PredictorName } from '../../../../../packages/contracts/research';
import { researchApi, researchStream } from '../../services/research';
import { useResearch } from '../../state/research';
import { INTERRUPTION_MODE_LIST, POLICY_LIST } from './presentation';

export function useResearchSession() {
    const frame = useResearch(s => s.frame);
    const connected = useResearch(s => s.connected);
    const [scenarios, setScenarios] = useState<string[]>([]);
    const [policyDetails, setPolicyDetails] = useState<PolicyDescriptor[]>(POLICY_LIST);
    const [interruptionModes, setInterruptionModes] = useState<InterruptionModeDescriptor[]>(INTERRUPTION_MODE_LIST);
    const [predictors, setPredictors] = useState<PredictorName[]>(['historical', 'physical']);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let alive = true;
        researchApi.catalog().then(v => {
            if (!alive) return;
            setScenarios(v.scenarios);
            if (v.policy_details?.length) setPolicyDetails(v.policy_details);
            if (v.interruption_mode_details?.length) setInterruptionModes(v.interruption_mode_details);
            if (v.predictors?.length) setPredictors(v.predictors);
        }).catch(e => {
            if (alive) setError(`API bağlantısı kurulamadı: ${e.message}`);
        });

        const sid = sessionStorage.getItem('waretwin-research-session');
        if (sid && !useResearch.getState().frame) {
            researchApi.state(sid)
                .then(f => { if (alive) useResearch.getState().replace(f); })
                .catch(() => {
                    if (alive) {
                        sessionStorage.removeItem('waretwin-research-session');
                        setError('Önceki oturum bulunamadı. Yeni bir oturum oluşturabilirsiniz.');
                    }
                })
                .finally(() => { if (alive) setLoading(false); });
        } else {
            setLoading(false);
        }
        return () => { alive = false; };
    }, []);

    useEffect(() => {
        if (frame?.session_id)
            return researchStream(frame.session_id, useResearch.getState().apply, useResearch.getState().setConnected);
    }, [frame?.session_id]);

    async function create(config: CreateSession) {
        if (busy) return false;
        setBusy(true);
        setError('');
        const previousId = frame?.session_id ?? null;
        try {
            let next;
            try {
                next = await researchApi.create(config);
            } catch (firstErr) {
                const msg = (firstErr as Error).message;
                if (previousId && msg.includes('8 active sessions')) {
                    await researchApi.close(previousId).catch(() => {});
                    next = await researchApi.create(config);
                } else {
                    throw firstErr;
                }
            }
            if (previousId && previousId !== next.session_id)
                await researchApi.close(previousId).catch(() => {});
            useResearch.getState().replace(next);
            sessionStorage.setItem('waretwin-research-session', next.session_id);
            return true;
        } catch (e) {
            setError((e as Error).message);
            return false;
        } finally {
            setBusy(false);
        }
    }

    async function send(command: CommandPayload) {
        if (!frame || !connected || busy) return false;
        setBusy(true);
        setError('');
        try {
            useResearch.getState().apply(await researchApi.command(frame.session_id, command));
            return true;
        } catch (e) {
            setError((e as Error).message);
            return false;
        } finally {
            setBusy(false);
        }
    }

    return {
        frame,
        connected,
        scenarios,
        policyDetails,
        interruptionModes,
        predictors,
        busy,
        loading,
        error,
        setError,
        create,
        send,
    };
}

export type ResearchSession = ReturnType<typeof useResearchSession>;
