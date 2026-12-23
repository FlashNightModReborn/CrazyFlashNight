// The original's iframe owns every AudioContext here. No CF7 BGM lease is added.
// Use the browser API boundary, keeping upstream sound decoding/mixing unchanged.
export function ownAudioContexts(win = window, initiallyPaused = false, onFailure = () => {}) {
    const Native = win.AudioContext, contexts = new Set(), pending = new Set(), changes = new Set(), closes = new WeakMap();
    let paused = initiallyPaused, closed = false, closing, closeFailed = false, pauseFailed = false;
    if (!Native) throw new Error('audio_unavailable');
    class Owned extends Native {
        constructor(...args) {
            if (closed) throw new Error('audio_owner_closed');
            super(...args); contexts.add(this);
            if (paused) {
                let initial;
                try { initial = Promise.resolve(super.suspend()); } catch (error) { initial = Promise.reject(error); }
                changes.add(initial);
                initial.then(() => changes.delete(initial), () => {
                    changes.delete(initial); pauseFailed = true; if (!closed) onFailure('audio_unavailable');
                });
            }
        }
        resume() { return paused || closed ? Promise.resolve() : super.resume(); }
        close() {
            if (closes.has(this)) return closes.get(this);
            let result;
            try { result = Promise.resolve(super.close()); } catch (error) { result = Promise.reject(error); }
            closes.set(this, result); pending.add(result);
            // Upstream may start close and catch its rejection before the consumer disposes.
            // Retain that failure, without retaining an unbounded list of closed contexts.
            result.then(() => { contexts.delete(this); pending.delete(result); }, () => {
                closeFailed = true; contexts.delete(this); pending.delete(result);
            });
            return result;
        }
    }
    win.AudioContext = Owned;
    // In an unactivated cross-origin frame WebView2 may leave resume() pending
    // indefinitely. The VM and its input handlers must start before the first gesture.
    const gestures = ['pointerdown', 'pointerup', 'keydown'];
    const needsGesture = () => win.navigator?.userActivation?.hasBeenActive === false;
    const resume = () => Promise.all([...contexts].map(async context => {
        if (context.state !== 'closed') await context.resume();
    }));
    function disarm() {
        for (const event of gestures) win.removeEventListener?.(event, activate, true);
    }
    function activate() {
        if (paused || closed || needsGesture()) return;
        disarm();
        resume().catch(() => { if (!closed) onFailure('audio_unavailable'); });
    }
    return {
        async pause() { paused = true; await Promise.all([...contexts].map(c => Promise.resolve().then(() => c.state === 'closed' ? undefined : c.suspend()))); },
        async play() {
            await Promise.all([...changes]); if (pauseFailed) throw new Error('audio_unavailable');
            if (closed) return;
            paused = false;
            if (needsGesture()) {
                for (const event of gestures) win.addEventListener(event, activate, true);
                return;
            }
            disarm();
            await resume();
        },
        close() {
            if (closed) return closing; closed = true;
            disarm();
            if (win.AudioContext === Owned) win.AudioContext = Native;
            // One broken context must not prevent release of the remaining owners.
            const started = [...contexts].map(context => context.close());
            closing = Promise.allSettled([...new Set([...pending, ...started])])
                .then(results => {
                    contexts.clear(); pending.clear();
                    if (closeFailed || results.some(result => result.status === 'rejected')) throw new Error('audio_cleanup_failed');
                });
            return closing;
        }
    };
}
