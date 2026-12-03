import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { createTelegramChannel } from '../lib/channels/telegram.js'
import { LocalTelegramBridge, localTelegramBridgeFromEnv } from '../lib/engine/local-telegram-bridge.js'
import { readDeliveryHistory } from '../lib/engine/delivery-history.js'
import { ChannelManager } from '../lib/manager.js'

function temporaryDirectory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'im-connect-local-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('local bridge configuration fails closed with a non-loopback URL or readable token file', t => {
  const file = join(temporaryDirectory(t), 'token')
  writeFileSync(file, 'test-key', { mode: 0o600 })
  const env = {
    DSH_GATEWAY_BRIDGE_URL: 'http://127.0.0.1:3131/relay',
    DSH_GATEWAY_BRIDGE_TOKEN_FILE: file,
    DSH_GATEWAY_TELEGRAM_ACCOUNT_ID: 'telegram_demo',
    DSH_GATEWAY_TELEGRAM_USER_ID: '1234',
    DSH_GATEWAY_AGENT_PRESET: 'local-example',
  }
  assert.equal(localTelegramBridgeFromEnv({}), undefined)
  assert.throws(() => localTelegramBridgeFromEnv({ DSH_GATEWAY_BRIDGE_URL: '' }), /Incomplete/)
  assert.throws(() => localTelegramBridgeFromEnv({ ...env, DSH_GATEWAY_BRIDGE_URL: 'http://example.org/relay' }), /loopback/)
  assert.equal(localTelegramBridgeFromEnv(env).userId, '1234')
  chmodSync(file, 0o644)
  assert.throws(() => localTelegramBridgeFromEnv(env), /0600/)
})

test('adapter commits cursor after durable routing and admits only the configured private sender', async t => {
  const dir = temporaryDirectory(t)
  const offsets = [], inbound = [], receipts = []
  const bridge = new LocalTelegramBridge('telegram', '1234', 'local-example', 'http://127.0.0.1:3131/relay', 'test-key')
  const date = 1_700_000_000
  const dm = { type: 'private', id: 1234 }
  const owner = { id: 1234 }
  const items = [
    { update_id: 1, message: { message_id: 1, chat: { type: 'group', id: 1234 }, from: owner, text: 'group' } },
    { update_id: 2, message: { message_id: 2, chat: dm, from: { id: 3100 }, text: 'wrong sender' } },
    { update_id: 3, message: { message_id: 3, chat: { type: 'private', id: 3100 }, from: owner, text: 'wrong chat' } },
    { update_id: 4, message: { message_id: 4, chat: dm, from: owner, caption: '/native', photo: [{ file_id: 'file' }] } },
    { update_id: 5, message: { message_id: 5, chat: dm, from: owner, text: '/native', date } },
    { update_id: 6, callback_query: { id: 'cb1', from: owner, data: 'bad', message: { message_id: 50, chat: dm, from: owner, date } } },
    { update_id: 7, callback_query: { id: 'cb2', from: owner, data: 'confirm', message: { message_id: 51, chat: dm, from: { id: 42 }, date } } },
  ]
  const tg = result => Response.json({ ok: true, result })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    const path = new URL(url).pathname
    if (path === '/relay/route') {
      assert.equal(options.headers.authorization, 'Bearer test-key')
      inbound.push(body)
      if (inbound.length === 1) return new Response(null, { status: 503 })
      return Response.json({ action: 'handled' })
    }
    switch (path.split('/').at(-1)) {
      case 'getMe': return tg({ id: 42, is_bot: true })
      case 'getWebhookInfo': return tg({})
      case 'answerCallbackQuery': receipts.push(body.callback_query_id); return tg(true)
      case 'sendMessage': return tg({ message_id: 100 })
      case 'getUpdates': {
        offsets.push(body.offset)
        const pending = items.filter(update => update.update_id >= body.offset)
        if (pending.length) return tg(pending)
        await sleep(2000, undefined, { signal: options.signal })
        return tg([])
      }
      default: throw new Error(`Unexpected endpoint: ${path}`)
    }
  })
  const channel = createTelegramChannel({ token: 'fake-token', stateDir: dir, localTelegramBridge: bridge }, () => {})
  channel.setMessageHandler(() => assert.fail('native handler called'))
  await channel.start()
  try {
    for (let i = 0; offsets.at(-1) !== 8 && i < 100; i++) await sleep(50)
    assert.deepEqual(offsets, [0, 5, 8])
    assert.deepEqual(inbound, [
      { updateId: '5', chatId: '1234', userId: '1234', messageId: '5', timestamp: date, text: '/native' },
      { updateId: '5', chatId: '1234', userId: '1234', messageId: '5', timestamp: date, text: '/native' },
      { updateId: '7', chatId: '1234', userId: '1234', messageId: '51', timestamp: date, text: '', callbackId: 'cb2', callbackData: 'confirm' },
    ])
    assert.deepEqual(receipts, ['cb2'])
    assert.equal(JSON.parse(readFileSync(join(dir, 'cursor.json'))).offset, 8)
  } finally {
    await channel.stop()
  }
})

test('bridge opens one managed request, retains the original date and gates every stream', async t => {
  const dir = temporaryDirectory(t)
  const hooks = {}, submitted = []
  let allowed = false
  const bridge = new LocalTelegramBridge('telegram', '1234', 'local-example', 'http://127.0.0.1:3131', 'test-key')
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).pathname, '/permit')
    return Response.json({ allowed })
  })
  const ctx = {
    on(name, fn) { hooks[name] = fn; return () => {} },
    get() {},
    permissionPresets: { names: ['review'], defaultPreset: 'review', optionOf: value => ({ value, name: value }) },
  }
  const manager = new ChannelManager({
    ctx, stateDir: dir, log() {},
    engineConfig: { cwd: dir, provider: 'test', model: 'test', agentPreset: bridge.preset, mergeTimeoutSecs: 5, permissionPreset: 'review', localTelegramBridge: bridge },
  })
  t.after(() => manager.disposeApi())
  manager.installLocalModelGate()
  const engine = manager.engine
  const sessionId = 'dsh-im-session-test'
  const record = { sessionId, channel: bridge.accountId, kind: 'dm', chatId: bridge.userId, title: 'Telegram', agentPreset: bridge.preset, updatedAt: new Date().toISOString() }
  engine.store.upsert('telegram:dm:1234', record)
  engine.router.getOrCreate = async () => ({ sessionId })
  engine.router.followup = (_, message) => submitted.push(message)
  let jobHandler
  engine.register({ id: bridge.accountId, maxMessageLength: 4096, setBridgeJobHandler(fn) { jobHandler = fn } })
  const job = { id: 'job-1', chatId: '1234', userId: '1234', text: '/shell "today"', timestamp: Date.parse('2026-04-18T23:30:00Z') / 1000, timezone: 'Europe/Paris' }
  const signal = new AbortController().signal
  assert.equal(await jobHandler(job, signal), 'retry')
  assert.deepEqual(submitted, [])
  allowed = true
  assert.equal(await jobHandler(job, signal), 'submitted')
  assert.equal(await jobHandler(job, signal), 'unknown')
  assert.equal(submitted.length, 1)
  const request = submitted[0]
  assert.deepEqual(JSON.parse(request.content[0].text), { localDate: '2026-04-19', timezone: 'Europe/Paris', receivedAt: '2026-04-18T23:30:00.000Z', text: job.text })
  const stream = id => hooks['llm/stream']({ sessionId: id, signal }, async function* () { yield 'ok' }).next()
  await assert.rejects(stream(sessionId), /closed/)
  await assert.rejects(stream('outside'), /closed/)
  hooks['session/event']({ id: sessionId }, { type: 'turn/start', data: { turn: 1 } })
  hooks['agent/inbox/claimed']({ agent: { session: { id: sessionId } }, message: request, turn: 1 })
  assert.equal((await stream(sessionId)).value, 'ok')
  allowed = false
  await assert.rejects(stream(sessionId), /closed/)
  assert.equal(await jobHandler(job, signal), 'submitted')
  assert.equal(submitted.length, 1)
})

test('dedicated profile recovers an exact completed turn without opening a session controller', async () => {
  let closed = false
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { id: 'unrelated' } },
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'unrelated answer' }] } } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'user/message', data: { source: { rpcId: 'bridge-request' } } },
    { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: 'durable answer' }] } } },
    { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
  ]
  const ctx = { get(name) {
    if (name === 'sessionQuery') return { async observeSession(id) {
      assert.equal(id, 'managed-session')
      return { events, [Symbol.dispose]() { closed = true } }
    } }
  } }
  const result = await readDeliveryHistory(ctx, 'managed-session', 'bridge-request', new AbortController().signal, true, true)
  assert.deepEqual(result, { turn: 2, text: 'durable answer', kind: 'completed' })
  assert.equal(closed, true)
})
