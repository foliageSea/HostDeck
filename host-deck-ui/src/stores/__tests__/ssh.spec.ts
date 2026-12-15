import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const { connectMock, disconnectMock, messageSuccessMock, messageErrorMock } = vi.hoisted(() => ({
  connectMock: vi.fn(),
  disconnectMock: vi.fn(),
  messageSuccessMock: vi.fn(),
  messageErrorMock: vi.fn(),
}))

vi.mock('@/api/auth', () => ({
  authApi: {
    connect: connectMock,
    disconnect: disconnectMock,
  },
}))

vi.mock('@/lib/ui', () => ({
  getUiApi: () => ({
    message: {
      success: messageSuccessMock,
      error: messageErrorMock,
      warning: vi.fn(),
      info: vi.fn(),
    },
  }),
}))

import { formatSshDisconnectReason, useSshStore } from '../ssh'

class MockWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: MockWebSocket[] = []

  readonly url: string
  readyState = MockWebSocket.CONNECTING
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  sent: string[] = []

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close(code = 1000, reason = '') {
    this.readyState = MockWebSocket.CLOSED
    this.onclose?.({ code, reason } as CloseEvent)
  }

  emitOpen() {
    this.readyState = MockWebSocket.OPEN
    this.onopen?.({} as Event)
  }

  emitMessage(data: string) {
    this.onmessage?.({ data } as MessageEvent)
  }

  emitClose(code: number, reason = '') {
    this.readyState = MockWebSocket.CLOSED
    this.onclose?.({ code, reason } as CloseEvent)
  }
}

function getSessionSockets() {
  return MockWebSocket.instances.filter((ws) => ws.url.includes('/api/ws/session'))
}

describe('useSshStore reconnect and desktop keep-alive', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    MockWebSocket.instances = []
    connectMock.mockReset()
    disconnectMock.mockReset().mockResolvedValue({ success: true })
    messageSuccessMock.mockReset()
    messageErrorMock.mockReset()
    vi.stubGlobal('WebSocket', MockWebSocket)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps desktop connected and auto-reconnects on unexpected SSH drop', async () => {
    connectMock.mockResolvedValueOnce({ connectionId: 'conn-2' })

    const store = useSshStore()
    store.setSession('conn-1', '10.0.0.1', 22, 'root', {
      serverId: 7,
      host: '10.0.0.1',
      port: 22,
      username: 'root',
    })

    const firstSessionWs = getSessionSockets().at(-1)!
    firstSessionWs.emitOpen()
    expect(store.sessionStatus).toBe('connected')

    firstSessionWs.emitMessage(
      JSON.stringify({
        type: 'status',
        status: 'disconnected',
        reason: 'socketSilence',
        detail: 'no socket bytes for 180s',
      }),
    )

    // Desktop remains mounted while auto-reconnect is scheduled.
    expect(store.isConnected).toBe(true)
    expect(store.sshLost).toBe(true)
    expect(store.sshReconnecting).toBe(true)
    expect(store.sshDisconnectReason).toBe('socketSilence')
    expect(store.sshDisconnectDetail).toBe('no socket bytes for 180s')
    expect(store.sessionStatus).toBe('reconnecting')

    await vi.advanceTimersByTimeAsync(1500)

    expect(connectMock).toHaveBeenCalledWith({
      serverId: 7,
      host: '10.0.0.1',
      port: 22,
      username: 'root',
    })
    expect(store.connectionId).toBe('conn-2')
    expect(store.isConnected).toBe(true)
    expect(store.sshLost).toBe(false)
    expect(store.sshReconnecting).toBe(false)
    expect(store.reconnectGeneration).toBe(1)
    expect(messageSuccessMock).toHaveBeenCalledWith('SSH 连接已自动恢复。')

    const latestSessionWs = getSessionSockets().at(-1)!
    expect(latestSessionWs.url).toContain('connectionId=conn-2')
  })

  it('stops auto-retry on permanent auth error and allows manual reconnect', async () => {
    connectMock
      .mockRejectedValueOnce(new Error('Authentication failed: invalid password'))
      .mockResolvedValueOnce({ connectionId: 'conn-3' })

    const store = useSshStore()
    store.setSession('conn-1', '10.0.0.1', 22, 'root', {
      serverId: 7,
      host: '10.0.0.1',
      port: 22,
      username: 'root',
    })

    const ws = getSessionSockets().at(-1)!
    ws.emitOpen()
    ws.emitClose(4011, 'SSH Connection Lost')

    await vi.advanceTimersByTimeAsync(1500)
    expect(connectMock).toHaveBeenCalledTimes(1)
    expect(store.isConnected).toBe(true)
    expect(store.sshLost).toBe(true)
    expect(store.sshReconnecting).toBe(false)
    expect(store.sessionStatus).toBe('disconnected')
    expect(store.sshReconnectError).toContain('Authentication failed')

    // No further automatic retries should fire.
    await vi.advanceTimersByTimeAsync(10000)
    expect(connectMock).toHaveBeenCalledTimes(1)

    const ok = await store.reconnectSsh()
    expect(ok).toBe(true)
    expect(store.connectionId).toBe('conn-3')
    expect(store.sshLost).toBe(false)
  })

  it('does not auto-reconnect when disconnected manually but preserves desktop until exit', async () => {
    const store = useSshStore()
    store.setSession('conn-1', '10.0.0.1', 22, 'root', {
      serverId: 7,
      host: '10.0.0.1',
      port: 22,
      username: 'root',
    })

    const ws = getSessionSockets().at(-1)!
    ws.emitOpen()
    ws.emitMessage(
      JSON.stringify({
        type: 'status',
        status: 'disconnected',
        reason: 'manual',
      }),
    )

    expect(store.isConnected).toBe(true)
    expect(store.sshLost).toBe(true)
    expect(store.sshReconnecting).toBe(false)
    expect(store.sessionStatus).toBe('disconnected')

    await vi.advanceTimersByTimeAsync(10000)
    expect(connectMock).not.toHaveBeenCalled()

    await store.clearSession()
    expect(store.isConnected).toBe(false)
    expect(store.sshLost).toBe(false)
    expect(disconnectMock).not.toHaveBeenCalled()
  })

  it('disconnects an orphan connection if clearSession runs while reconnect is in flight', async () => {
    let resolveConnect!: (value: { connectionId: string }) => void
    connectMock.mockReturnValueOnce(
      new Promise<{ connectionId: string }>((resolve) => {
        resolveConnect = resolve
      }),
    )

    const store = useSshStore()
    store.setSession('conn-1', '10.0.0.1', 22, 'root', {
      serverId: 7,
      host: '10.0.0.1',
      port: 22,
      username: 'root',
    })

    const ws = getSessionSockets().at(-1)!
    ws.emitOpen()
    ws.emitClose(4011, 'SSH Connection Lost')

    await vi.advanceTimersByTimeAsync(1500)
    expect(connectMock).toHaveBeenCalledTimes(1)

    await store.clearSession()
    resolveConnect({ connectionId: 'conn-orphan' })
    await Promise.resolve()
    await Promise.resolve()

    expect(store.isConnected).toBe(false)
    expect(disconnectMock).toHaveBeenCalledWith('conn-orphan')
  })

  it('formats known disconnect reasons cleanly', () => {
    expect(formatSshDisconnectReason('socketSilence')).toContain('无响应')
    expect(formatSshDisconnectReason('idleTimeout')).toContain('空闲超时')
    expect(formatSshDisconnectReason('socketClosed')).toContain('远程主机')
    expect(formatSshDisconnectReason('unknown')).toBe('SSH 连接已断开')
  })
})
