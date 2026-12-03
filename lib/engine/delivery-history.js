var __addDisposableResource = (this && this.__addDisposableResource) || function (env, value, async) {
    if (value !== null && value !== void 0) {
        if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
        var dispose, inner;
        if (async) {
            if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
            dispose = value[Symbol.asyncDispose];
        }
        if (dispose === void 0) {
            if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
            dispose = value[Symbol.dispose];
            if (async) inner = dispose;
        }
        if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
        if (inner) dispose = function() { try { inner.call(this); } catch (e) { return Promise.reject(e); } };
        env.stack.push({ value: value, dispose: dispose, async: async });
    }
    else if (async) {
        env.stack.push({ async: true });
    }
    return value;
};
var __disposeResources = (this && this.__disposeResources) || (function (SuppressedError) {
    return function (env) {
        function fail(e) {
            env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
            env.hasError = true;
        }
        var r, s = 0;
        function next() {
            while (r = env.stack.pop()) {
                try {
                    if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
                    if (r.dispose) {
                        var result = r.dispose.call(r.value);
                        if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) { fail(e); return next(); });
                    }
                    else s |= 1;
                }
                catch (e) {
                    fail(e);
                }
            }
            if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
            if (env.hasError) throw env.error;
        }
        return next();
    };
})(typeof SuppressedError === "function" ? SuppressedError : function (error, suppressed, message) {
    var e = new Error(message);
    return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
import { recoverTurn } from './deferred-delivery.js';
/** 使用 Chat 的冷历史读取接口，不 resolveAgent，不恢复执行。读取窗口有界。 */
export async function readDeliveryHistory(host, sessionId, requestId, signal, skipInterimText = false, localBridge = false) {
    const reader = host.get('sessionController');
    if (!reader?.follow) {
        const env_1 = { stack: [], error: void 0, hasError: false };
        try {
            if (!localBridge)
                return;
            const query = host.get('sessionQuery');
            if (!query?.observeSession)
                return;
            signal.throwIfAborted();
            const observed = __addDisposableResource(env_1, await query.observeSession(sessionId), false);
            signal.throwIfAborted();
            return recoverTurn(observed.events.slice(-20_000), requestId, skipInterimText);
        }
        catch (e_1) {
            env_1.error = e_1;
            env_1.hasError = true;
        }
        finally {
            __disposeResources(env_1);
        }
    }
    const address = { kind: 'session', sessionId };
    let snapshot;
    for await (const frame of await reader.follow({ address, maxMessages: 100 }, signal)) {
        if (frame.type !== 'snapshot')
            return undefined;
        snapshot = frame;
        break;
    }
    if (!snapshot)
        return undefined;
    let records = snapshot.records;
    let hasMore = snapshot.hasMore;
    for (let count = 0; count < 20 && !signal.aborted; count++) {
        const events = records.flatMap(record => record.type === 'event' && record.event ? [record.event] : []);
        const result = recoverTurn(events, requestId, skipInterimText);
        if (result)
            return result;
        if (!hasMore || !reader.page)
            return undefined;
        const beforeSeq = events[0]?.seq;
        if (!Number.isSafeInteger(beforeSeq))
            return undefined;
        const page = await reader.page({ address, throughSeq: snapshot.cursor, beforeSeq, maxMessages: 100 }, signal);
        const first = page.records.find(record => record.type === 'event')?.event?.seq;
        if (first === undefined || first >= beforeSeq)
            return undefined;
        records = [...page.records, ...records];
        if (records.length > 20000)
            return undefined;
        hasMore = page.hasMore;
    }
    return undefined;
}
//# sourceMappingURL=delivery-history.js.map