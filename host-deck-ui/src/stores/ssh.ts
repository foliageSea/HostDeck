import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { MonitorResponse } from '@/api/system'
import { authApi, type ConnectParams } from '@/api/auth'
import { serverApi, type SavedServer, type ServerUpdatePayload } from '@/api/server'
import { getUiApi } from '@/lib/ui'

export { type SavedServer }

export type SessionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting'

export type SshDisconnectReason =
  | 'manual'
  | 'idleTimeout'
  | 'socketSilence'
  | 'socketError'
  | 'socketClosed'
  | 'clientError'
  | 'clientClosed'
  | 'disposed'

export function formatSshDisconnectReason(reason?: string | null): string {
  switch (reason) {
    case 'socketSilence':
      return '连接长时间无响应（可能因网络中断或设备休眠）'
    case 'idleTimeout':
      return '连接空闲超时已自动回收'
    case 'socketError':
      return '网络连接发生异常'
    case 'socketClosed':
      return '远程主机关闭了连接'
    case 'clientError':
      return 'SSH 传输层发生异常'
    case 'clientClosed':
      return 'SSH 会话已关闭'
    case 'manual':
      return 'SSH 会话已被主动断开'
    case 'disposed':
      return '后端服务已关闭或重启'
    default:
      return 'SSH 连接已断开'
  }
}

const reconnectDelaysMs = [1000, 2000, 4000, 8000]
const sshAutoReconnectDelaysMs = [1500, 3000, 6000]
const sshMaxAutoReconnectAttempts = sshAutoReconnectDelaysMs.length
const heartbeatTimeoutMs = 25000
let globalSessionListenersRegistered = false

function isPermanentReconnectError(message: string): boolean {
  return /auth|password|private key|permission denied|server not found|invalid/i.test(message)
}

function omitSecrets(server: SavedServer): SavedServer {
  const safeServer = { ...server }
  delete safeServer.password
  delete safeServer.privateKey
  return safeServer
}

export const useSshStore = defineStore('ssh', () => {
  const connectionId = ref<string | null>(null)
  const isConnected = ref(false)
  const sessionStatus = ref<SessionStatus>('disconnected')
  const host = ref('')
  const port = ref<number | null>(null)
  const username = ref('')
  const savedServers = ref<SavedServer[]>([])
  const monitorData = ref<MonitorResponse | null>(null)
  const monitorError = ref<string | null>(null)
  const connectPayload = ref<ConnectParams | null>(null)
  const sshLost = ref(false)
  const sshReconnecting = ref(false)
  const sshReconnectAttempt = ref(0)
  const sshDisconnectReason = ref<string | null>(null)
  const sshDisconnectDetail = ref<string | null>(null)
  const sshReconnectError = ref<string | null>(null)
  const reconnectGeneration = ref(0)

  let monitorWs: WebSocket | null = null
  let monitorReconnectTimer: number | null = null
  let sessionWs: WebSocket | null = null
  let sessionReconnectTimer: number | null = null
  let sessionPingTimer: number | null = null
  let sshReconnectTimer: number | null = null
  let sshReconnectPromise: Promise<boolean> | null = null
  let sshDisconnectEpoch = 0
  let isIntentionalClose = false
  let lastPongAt = 0
  let reconnectAttempt = 0

  const canAutoReconnect = computed(() => {
    const payload = connectPayload.value
    if (!payload) {
      return false
    }

    return (
      payload.serverId !== undefined ||
      Boolean(payload.password?.length) ||
      Boolean(payload.privateKey?.length)
    )
  })

  function stopSshReconnect() {
    if (sshReconnectTimer) {
      clearTimeout(sshReconnectTimer)
      sshReconnectTimer = null
    }
    sshReconnecting.value = false
  }

  function stopMonitorWs() {
    if (monitorReconnectTimer) {
      clearTimeout(monitorReconnectTimer)
      monitorReconnectTimer = null
    }

    const ws = monitorWs
    if (ws) {
      ws.onmessage = null
      ws.onclose = null
      ws.onerror = null
      ws.close(1000, 'Normal Closure')
      monitorWs = null
    }

    monitorData.value = null
    monitorError.value = null
  }

  function stopSessionWs() {
    if (sessionReconnectTimer) {
      clearTimeout(sessionReconnectTimer)
      sessionReconnectTimer = null
    }

    if (sessionPingTimer) {
      clearInterval(sessionPingTimer)
      sessionPingTimer = null
    }

    const ws = sessionWs
    if (ws) {
      ws.onopen = null
      ws.onmessage = null
      ws.onclose = null
      ws.onerror = null
      ws.close(1000, 'Normal Closure')
      sessionWs = null
    }
  }

  async function clearSession() {
    const currentConnectionId = connectionId.value
    const wasSshLost = sshLost.value

    sshDisconnectEpoch += 1
    isIntentionalClose = true
    stopSshReconnect()
    stopSessionWs()
    stopMonitorWs()
    connectionId.value = null
    isConnected.value = false
    sessionStatus.value = 'disconnected'
    sshLost.value = false
    sshReconnecting.value = false
    sshReconnectAttempt.value = 0
    sshDisconnectReason.value = null
    sshDisconnectDetail.value = null
    sshReconnectError.value = null
    host.value = ''
    port.value = null
    username.value = ''
    connectPayload.value = null

    if (!currentConnectionId || wasSshLost) {
      return
    }

    try {
      await authApi.disconnect(currentConnectionId)
    } catch (error) {
      console.error('Failed to disconnect SSH session', error)
    }
  }

  function scheduleAutoSshReconnect(attemptIndex: number) {
    if (!isConnected.value || isIntentionalClose || !sshLost.value || !canAutoReconnect.value) {
      return
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      sshReconnecting.value = false
      sessionStatus.value = 'disconnected'
      sshReconnectError.value = '当前网络离线，恢复联网后将自动重连。'
      return
    }

    const delay =
      sshAutoReconnectDelaysMs[Math.min(attemptIndex, sshAutoReconnectDelaysMs.length - 1)]
    sshReconnecting.value = true
    sessionStatus.value = 'reconnecting'
    if (sshReconnectTimer) {
      clearTimeout(sshReconnectTimer)
    }
    sshReconnectTimer = window.setTimeout(() => {
      sshReconnectTimer = null
      void attemptSshReconnect({ auto: true })
    }, delay)
  }

  async function attemptSshReconnect(options: { auto: boolean }): Promise<boolean> {
    if (sshReconnectPromise) {
      return sshReconnectPromise
    }

    const payload = connectPayload.value
    if (!isConnected.value || isIntentionalClose || !payload || !canAutoReconnect.value) {
      sshReconnecting.value = false
      sessionStatus.value = 'disconnected'
      return false
    }

    const epoch = sshDisconnectEpoch
    sshReconnecting.value = true
    sessionStatus.value = 'reconnecting'
    sshReconnectError.value = null
    sshReconnectAttempt.value = options.auto ? sshReconnectAttempt.value + 1 : 1

    const task = (async () => {
      try {
        const data = await authApi.connect(payload)
        if (epoch !== sshDisconnectEpoch || !isConnected.value || isIntentionalClose) {
          void authApi.disconnect(data.connectionId).catch(() => undefined)
          return false
        }

        connectionId.value = data.connectionId
        sshLost.value = false
        sshReconnecting.value = false
        sshReconnectAttempt.value = 0
        sshDisconnectReason.value = null
        sshDisconnectDetail.value = null
        sshReconnectError.value = null
        reconnectAttempt = 0
        sessionStatus.value = 'connecting'
        reconnectGeneration.value += 1
        startSessionWs()
        startMonitorWs()
        getUiApi().message.success(options.auto ? 'SSH 连接已自动恢复。' : 'SSH 连接已恢复。')
        return true
      } catch (error) {
        if (epoch !== sshDisconnectEpoch || !isConnected.value || isIntentionalClose) {
          return false
        }

        const message = error instanceof Error ? error.message : 'SSH 重连失败。'
        sshReconnectError.value = message

        if (
          options.auto &&
          !isPermanentReconnectError(message) &&
          sshReconnectAttempt.value < sshMaxAutoReconnectAttempts
        ) {
          scheduleAutoSshReconnect(sshReconnectAttempt.value)
          return false
        }

        sshReconnecting.value = false
        sessionStatus.value = 'disconnected'
        if (!options.auto) {
          getUiApi().message.error(`SSH 重连失败：${message}`)
        }
        return false
      } finally {
        sshReconnectPromise = null
      }
    })()

    sshReconnectPromise = task
    return task
  }

  async function reconnectSsh(): Promise<boolean> {
    if (!isConnected.value || isIntentionalClose) {
      return false
    }

    if (sshReconnectTimer) {
      clearTimeout(sshReconnectTimer)
      sshReconnectTimer = null
    }

    sshReconnectAttempt.value = 0
    sshReconnectError.value = null
    return attemptSshReconnect({ auto: false })
  }

  function handleSessionLost(reason?: string | null, detail?: string | null) {
    if (!isConnected.value || isIntentionalClose) {
      return
    }

    if (sshLost.value) {
      if (!sshDisconnectReason.value && reason) {
        sshDisconnectReason.value = reason
      }
      if (!sshDisconnectDetail.value && detail) {
        sshDisconnectDetail.value = detail
      }
      return
    }

    stopSessionWs()
    stopMonitorWs()
    sshLost.value = true
    sshDisconnectReason.value = reason ?? null
    sshDisconnectDetail.value = detail ?? null
    sshReconnectError.value = null
    sshReconnectAttempt.value = 0

    if (reason === 'manual' || !canAutoReconnect.value) {
      sshReconnecting.value = false
      sessionStatus.value = 'disconnected'
      return
    }

    scheduleAutoSshReconnect(0)
  }

  function resumeSessionWs() {
    if (!isConnected.value) {
      return
    }

    if (sshLost.value) {
      if (
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        canAutoReconnect.value &&
        !sshReconnecting.value &&
        !sshReconnectTimer &&
        sshDisconnectReason.value !== 'manual' &&
        sshReconnectAttempt.value < sshMaxAutoReconnectAttempts
      ) {
        void attemptSshReconnect({ auto: true })
      }
      return
    }

    const ws = sessionWs
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send('ping')
      return
    }

    // 握手已在进行中，不要为了「立即恢复」反复重建连接。
    if (ws && ws.readyState === WebSocket.CONNECTING) {
      return
    }

    if (sessionReconnectTimer) {
      clearTimeout(sessionReconnectTimer)
      sessionReconnectTimer = null
    }

    sessionStatus.value = 'connecting'
    startSessionWs()
  }

  function handleVisibilityChange() {
    if (document.visibilityState !== 'visible') {
      return
    }

    resumeSessionWs()
  }

  function registerGlobalSessionListeners() {
    if (globalSessionListenersRegistered) {
      return
    }

    globalSessionListenersRegistered = true
    window.addEventListener('online', resumeSessionWs)
    window.addEventListener('focus', resumeSessionWs)
    window.addEventListener('pageshow', resumeSessionWs)
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }

  registerGlobalSessionListeners()

  function startSessionWs() {
    stopSessionWs()
    if (!connectionId.value) {
      return
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const wsUrl = `${protocol}//${window.location.host}/api/ws/session?connectionId=${connectionId.value}`

    const ws = new WebSocket(wsUrl)
    sessionWs = ws
    ws.onopen = () => {
      if (sessionWs !== ws) {
        return
      }

      lastPongAt = Date.now()
      reconnectAttempt = 0
      sessionStatus.value = 'connected'
      ws.send('ping')
    }

    ws.onmessage = (event) => {
      if (sessionWs !== ws) {
        return
      }

      if (event.data === 'pong') {
        lastPongAt = Date.now()
        return
      }

      try {
        const payload = JSON.parse(event.data) as {
          status?: string
          reason?: string
          detail?: string
        }
        if (payload.status === 'disconnected') {
          handleSessionLost(payload.reason ?? null, payload.detail ?? null)
        }
      } catch (error) {
        console.error('Failed to parse session WS message', error)
      }
    }

    ws.onclose = (event) => {
      if (sessionWs !== ws) {
        return
      }

      sessionWs = null
      if (sessionPingTimer) {
        clearInterval(sessionPingTimer)
        sessionPingTimer = null
      }

      if (isIntentionalClose || !isConnected.value) {
        return
      }

      if (event.code === 4004 || event.code === 4011 || event.code === 1011) {
        handleSessionLost()
        return
      }

      sessionStatus.value = 'reconnecting'
      const delay = reconnectDelaysMs[Math.min(reconnectAttempt, reconnectDelaysMs.length - 1)]
      reconnectAttempt += 1
      sessionReconnectTimer = window.setTimeout(() => {
        sessionReconnectTimer = null
        sessionStatus.value = 'connecting'
        startSessionWs()
      }, delay)
    }

    sessionPingTimer = window.setInterval(() => {
      if (sessionWs !== ws || ws.readyState !== WebSocket.OPEN) {
        return
      }

      ws.send('ping')

      if (Date.now() - lastPongAt > heartbeatTimeoutMs) {
        ws.close(4001, 'heartbeat timeout')
      }
    }, 10000)
  }

  function startMonitorWs() {
    stopMonitorWs()
    if (!connectionId.value) {
      return
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const wsUrl = `${protocol}//${window.location.host}/api/ws/monitor?connectionId=${connectionId.value}`

    const ws = new WebSocket(wsUrl)
    monitorWs = ws
    ws.onmessage = (event) => {
      if (monitorWs !== ws) {
        return
      }

      try {
        const payload = JSON.parse(event.data) as {
          code?: number
          data?: MonitorResponse
          message?: string
        }
        if (payload.code === 200 && payload.data) {
          monitorError.value = null
          monitorData.value = payload.data
          return
        }

        if (payload.code && payload.code !== 200) {
          monitorData.value = null
          monitorError.value = payload.message || '监控数据推送失败。'
        }
      } catch (error) {
        console.error('Failed to parse monitor WS message', error)
      }
    }

    ws.onclose = () => {
      if (monitorWs !== ws) {
        return
      }

      monitorWs = null
      if (isIntentionalClose || !isConnected.value) {
        return
      }

      monitorReconnectTimer = window.setTimeout(() => {
        monitorReconnectTimer = null
        startMonitorWs()
      }, 3000)
    }
  }

  async function fetchServers() {
    try {
      savedServers.value = (await serverApi.list()).map(omitSecrets)
    } catch (error) {
      console.error('Failed to fetch servers', error)
      getUiApi().message.error('加载服务器列表失败。')
    }
  }

  async function addServer(server: Omit<SavedServer, 'id'>) {
    const nextServer = await serverApi.create(server)
    const safeServer = omitSecrets(nextServer)
    savedServers.value.unshift(safeServer)
    return safeServer
  }

  async function removeServer(id: number) {
    await serverApi.delete(id)
    savedServers.value = savedServers.value.filter((server) => server.id !== id)
  }

  async function updateServer(id: number, payload: ServerUpdatePayload) {
    await serverApi.update(id, payload)
    const targetIndex = savedServers.value.findIndex((server) => server.id === id)

    if (targetIndex !== -1) {
      savedServers.value[targetIndex] = {
        ...savedServers.value[targetIndex],
        ...omitSecrets(payload as SavedServer),
      }
    }
  }

  function setSession(
    nextConnectionId: string,
    nextHost: string,
    nextPort: number,
    nextUsername: string,
    payload?: ConnectParams,
  ) {
    sshDisconnectEpoch += 1
    stopSshReconnect()
    connectionId.value = nextConnectionId
    host.value = nextHost
    port.value = nextPort
    username.value = nextUsername
    isConnected.value = true
    isIntentionalClose = false
    reconnectAttempt = 0
    sshLost.value = false
    sshReconnecting.value = false
    sshReconnectAttempt.value = 0
    sshDisconnectReason.value = null
    sshDisconnectDetail.value = null
    sshReconnectError.value = null
    sessionStatus.value = 'connecting'
    connectPayload.value = payload ?? {
      host: nextHost,
      port: nextPort,
      username: nextUsername,
    }
    startSessionWs()
    startMonitorWs()
  }

  const baseConnectPayload = computed(() => connectPayload.value)
  const serverId = computed(() => connectPayload.value?.serverId ?? null)

  return {
    addServer,
    canAutoReconnect,
    clearSession,
    connectionId,
    fetchServers,
    baseConnectPayload,
    host,
    isConnected,
    monitorData,
    monitorError,
    port,
    reconnectGeneration,
    reconnectSsh,
    removeServer,
    savedServers,
    sessionStatus,
    serverId,
    setSession,
    sshDisconnectDetail,
    sshDisconnectReason,
    sshLost,
    sshMaxAutoReconnectAttempts,
    sshReconnectAttempt,
    sshReconnectError,
    sshReconnecting,
    updateServer,
    username,
  }
})
