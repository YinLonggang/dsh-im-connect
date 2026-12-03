import { constants, closeSync, fstatSync, openSync, readFileSync } from 'node:fs'

export interface BridgeUpdate {
  updateId: string
  chatId: string
  userId: string
  messageId: string
  timestamp: number
  text: string
  callbackData?: string
  callbackId?: string
}

export interface BridgeJob {
  id: string
  chatId: string
  userId: string
  text: string
  timestamp: number
  timezone: string
}

export type BridgeAck = 'submitted' | 'unknown' | 'retry'

export class LocalTelegramBridge {
  constructor(
    readonly accountId: string,
    readonly userId: string,
    readonly preset: string,
    private readonly url: string,
    private readonly token: string,
  ) {}

  owns(chatId: string, userId?: string): boolean {
    return chatId === this.userId && userId === this.userId
  }

  private async post(path: string, body: object, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const timeout = AbortSignal.timeout(5_000)
    try {
      const response = await fetch(this.url + path, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body), redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      if (!response.ok) throw new Error()
      const reply = await response.json()
      if (!reply || typeof reply !== 'object' || Array.isArray(reply)) throw new Error()
      return reply as Record<string, unknown>
    } catch {
      throw new Error(`Local Telegram bridge ${path} request failed`)
    }
  }

  async route(update: BridgeUpdate, signal: AbortSignal): Promise<string | undefined> {
    const { action, text } = await this.post('/route', update, signal)
    if (action !== 'handled' && action !== 'defer') throw new Error('Invalid local Telegram bridge action')
    return typeof text === 'string' && text ? text : undefined
  }

  async next(signal: AbortSignal): Promise<BridgeJob | undefined> {
    const { job } = await this.post('/next', {}, signal)
    if (job === undefined || job === null) return
    const value = job as Partial<BridgeJob>
    if (typeof value.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value.id)
      || value.chatId !== this.userId || value.userId !== this.userId
      || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 16_384
      || typeof value.timezone !== 'string' || !/^[A-Za-z0-9_+/-]{1,64}$/.test(value.timezone)
      || !Number.isSafeInteger(value.timestamp) || value.timestamp! <= 0 || value.timestamp! > 253_402_300_799) {
      throw new Error('Invalid local Telegram bridge job')
    }
    new Intl.DateTimeFormat('en', { timeZone: value.timezone })
    return value as BridgeJob
  }

  async ack(id: string, status: BridgeAck, signal: AbortSignal): Promise<void> {
    await this.post('/ack', { id, status }, signal)
  }

  async permits(signal?: AbortSignal, id?: string): Promise<boolean> {
    try {
      return (await this.post('/permit', id ? { id } : {}, signal)).allowed === true && !signal?.aborted
    } catch {
      return false
    }
  }
}

export function localTelegramBridgeFromEnv(env = process.env): LocalTelegramBridge | undefined {
  const {
    DSH_GATEWAY_BRIDGE_URL: address, DSH_GATEWAY_BRIDGE_TOKEN_FILE: tokenFile,
    DSH_GATEWAY_TELEGRAM_ACCOUNT_ID: accountId, DSH_GATEWAY_TELEGRAM_USER_ID: userId,
    DSH_GATEWAY_AGENT_PRESET: preset,
  } = env
  if (![address, tokenFile, accountId, userId, preset].some(value => value !== undefined)) return
  if (!address || !tokenFile || !accountId || !/^telegram(?:_[a-z0-9_-]+)?$/.test(accountId)
    || !userId || !/^[1-9][0-9]{0,15}$/.test(userId) || !Number.isSafeInteger(Number(userId))
    || !preset) throw new Error('Incomplete local Telegram bridge configuration')
  const url = new URL(address)
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.search || url.hash) {
    throw new Error('Local Telegram bridge URL must be a loopback HTTP URL')
  }
  const fd = openSync(tokenFile, constants.O_RDONLY | constants.O_NOFOLLOW)
  let token: string
  try {
    const file = fstatSync(fd)
    if (!file.isFile() || (file.mode & 0o777) !== 0o600 || file.uid !== process.getuid?.() || file.size > 4096) {
      throw new Error('Local Telegram bridge token file must be owned by the current user with mode 0600')
    }
    token = readFileSync(fd, 'utf8').trim()
  } finally {
    closeSync(fd)
  }
  if (!/^[!-~]+$/.test(token)) throw new Error('Invalid local Telegram bridge token')
  return new LocalTelegramBridge(accountId, userId, preset, url.href.replace(/\/$/, ''), token)
}
