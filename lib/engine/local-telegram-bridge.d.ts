export interface BridgeUpdate {
    updateId: string;
    chatId: string;
    userId: string;
    messageId: string;
    timestamp: number;
    text: string;
    callbackData?: string;
    callbackId?: string;
}
export interface BridgeJob {
    id: string;
    chatId: string;
    userId: string;
    text: string;
    timestamp: number;
    timezone: string;
}
export type BridgeAck = 'submitted' | 'unknown' | 'retry';
export declare class LocalTelegramBridge {
    readonly accountId: string;
    readonly userId: string;
    readonly preset: string;
    private readonly url;
    private readonly token;
    constructor(accountId: string, userId: string, preset: string, url: string, token: string);
    owns(chatId: string, userId?: string): boolean;
    private post;
    route(update: BridgeUpdate, signal: AbortSignal): Promise<string | undefined>;
    next(signal: AbortSignal): Promise<BridgeJob | undefined>;
    ack(id: string, status: BridgeAck, signal: AbortSignal): Promise<void>;
    permits(signal?: AbortSignal, id?: string): Promise<boolean>;
}
export declare function localTelegramBridgeFromEnv(env?: NodeJS.ProcessEnv): LocalTelegramBridge | undefined;
//# sourceMappingURL=local-telegram-bridge.d.ts.map