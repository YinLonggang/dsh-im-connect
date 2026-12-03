import { constants, closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
export class LocalTelegramBridge {
    accountId;
    userId;
    preset;
    url;
    token;
    constructor(accountId, userId, preset, url, token) {
        this.accountId = accountId;
        this.userId = userId;
        this.preset = preset;
        this.url = url;
        this.token = token;
    }
    owns(chatId, userId) {
        return chatId === this.userId && userId === this.userId;
    }
    async post(path, body, signal) {
        const timeout = AbortSignal.timeout(5_000);
        try {
            const response = await fetch(this.url + path, {
                method: 'POST',
                headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
                body: JSON.stringify(body), redirect: 'error',
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            });
            if (!response.ok)
                throw new Error();
            const reply = await response.json();
            if (!reply || typeof reply !== 'object' || Array.isArray(reply))
                throw new Error();
            return reply;
        }
        catch {
            throw new Error(`Local Telegram bridge ${path} request failed`);
        }
    }
    async route(update, signal) {
        const { action, text } = await this.post('/route', update, signal);
        if (action !== 'handled' && action !== 'defer')
            throw new Error('Invalid local Telegram bridge action');
        return typeof text === 'string' && text ? text : undefined;
    }
    async next(signal) {
        const { job } = await this.post('/next', {}, signal);
        if (job === undefined || job === null)
            return;
        const value = job;
        if (typeof value.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value.id)
            || value.chatId !== this.userId || value.userId !== this.userId
            || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 16_384
            || typeof value.timezone !== 'string' || !/^[A-Za-z0-9_+/-]{1,64}$/.test(value.timezone)
            || !Number.isSafeInteger(value.timestamp) || value.timestamp <= 0 || value.timestamp > 253_402_300_799) {
            throw new Error('Invalid local Telegram bridge job');
        }
        new Intl.DateTimeFormat('en', { timeZone: value.timezone });
        return value;
    }
    async ack(id, status, signal) {
        await this.post('/ack', { id, status }, signal);
    }
    async permits(signal, id) {
        try {
            return (await this.post('/permit', id ? { id } : {}, signal)).allowed === true && !signal?.aborted;
        }
        catch {
            return false;
        }
    }
}
export function localTelegramBridgeFromEnv(env = process.env) {
    const { DSH_GATEWAY_BRIDGE_URL: address, DSH_GATEWAY_BRIDGE_TOKEN_FILE: tokenFile, DSH_GATEWAY_TELEGRAM_ACCOUNT_ID: accountId, DSH_GATEWAY_TELEGRAM_USER_ID: userId, DSH_GATEWAY_AGENT_PRESET: preset, } = env;
    if (![address, tokenFile, accountId, userId, preset].some(value => value !== undefined))
        return;
    if (!address || !tokenFile || !accountId || !/^telegram(?:_[a-z0-9_-]+)?$/.test(accountId)
        || !userId || !/^[1-9][0-9]{0,15}$/.test(userId) || !Number.isSafeInteger(Number(userId))
        || !preset)
        throw new Error('Incomplete local Telegram bridge configuration');
    const url = new URL(address);
    if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname)
        || url.username || url.password || url.search || url.hash) {
        throw new Error('Local Telegram bridge URL must be a loopback HTTP URL');
    }
    const fd = openSync(tokenFile, constants.O_RDONLY | constants.O_NOFOLLOW);
    let token;
    try {
        const file = fstatSync(fd);
        if (!file.isFile() || (file.mode & 0o777) !== 0o600 || file.uid !== process.getuid?.() || file.size > 4096) {
            throw new Error('Local Telegram bridge token file must be owned by the current user with mode 0600');
        }
        token = readFileSync(fd, 'utf8').trim();
    }
    finally {
        closeSync(fd);
    }
    if (!/^[!-~]+$/.test(token))
        throw new Error('Invalid local Telegram bridge token');
    return new LocalTelegramBridge(accountId, userId, preset, url.href.replace(/\/$/, ''), token);
}
//# sourceMappingURL=local-telegram-bridge.js.map