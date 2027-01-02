// SPDX-License-Identifier: MPL-2.0

/** Trusted hosts can report recording to chat participants without receiving any media. */
export interface RecordingActivity {
    active(): boolean;
    subscribe(listener: (active: boolean) => void): () => void;
}

export function recordingActivity() {
    let current: AbortSignal | undefined;
    let disposed = false;
    const listeners = new Set<(active: boolean) => void>();
    const recording: RecordingActivity = {
        active: () => !!current,
        subscribe(listener) {
            if (!disposed) listeners.add(listener);
            return () => {listeners.delete(listener);};
        }
    };
    const publish = (session?: AbortSignal) => {
        const changed = !!session !== !!current;
        current = session;
        if (!changed) return;
        for (const listener of [...listeners]) {
            if (session !== current) break;
            if (!listeners.has(listener)) continue;
            // A busy or disconnected participant must never hold up capture or cleanup.
            try {Promise.resolve(listener(!!session)).catch(() => {});} catch {}
        }
    };
    return {
        recording,
        start(session: AbortSignal) {
            if (!disposed && !session.aborted) publish(session);
        },
        stop(session: AbortSignal) {
            // An earlier encoder may finish after the user has opened a new recording.
            if (current === session) publish();
        },
        dispose() {
            disposed = true;
            publish();
            listeners.clear();
        }
    };
}
