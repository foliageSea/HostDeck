import { http } from '@/lib/http'
import { consumeServerSentEvents } from '@/lib/sse'

export type SystemdScope = 'system' | 'user'
export type SystemdAction = 'start' | 'stop' | 'restart' | 'reload' | 'enable' | 'disable'

export interface SystemdUnitSummary {
  name: string
  loadState: string
  activeState: string
  subState: string
  unitFileState: string
  description: string
  isCritical: boolean
}

export interface SystemdUnitSnapshot {
  available: boolean
  unavailableReason?: string | null
  scope: SystemdScope
  isRoot: boolean
  usedSudo: boolean
  canManage: boolean
  items: SystemdUnitSummary[]
}

export interface SystemdUnitDetail {
  name: string
  description: string
  loadState: string
  activeState: string
  subState: string
  unitFileState: string
  mainPid: number | null
  memoryCurrentBytes: number | null
  cpuUsageNsec: number | null
  tasksCurrent: number | null
  fragmentPath: string | null
  dropInPaths: string[]
  execStart: string | null
  user: string | null
  workingDirectory: string | null
  restartPolicy: string | null
  activeEnterTimestamp: string | null
  inactiveEnterTimestamp: string | null
  result: string | null
  canReload: boolean
  isCustom: boolean
  isCritical: boolean
}

export interface SystemdUnitFileContent {
  unit: string
  path: string
  content: string
  writable: boolean
}

export interface SystemdLogSnapshot {
  unit: string
  scope: SystemdScope
  content: string
}

export type SystemdLogStreamEvent =
  | { event: 'connected'; data: { unit: string; scope: SystemdScope } }
  | { event: 'log'; data: { text: string } }
  | { event: 'done'; data: { ok: boolean } }
  | { event: 'error'; data: { message: string } }

function encodeUnit(unit: string) {
  return encodeURIComponent(unit)
}

export const systemdApi = {
  list: async (connectionId: string, scope: SystemdScope = 'system') => {
    const response = await http.get<SystemdUnitSnapshot>('/api/systemd/services', {
      params: { connectionId, scope },
    })
    return response.data
  },

  detail: async (connectionId: string, unit: string, scope: SystemdScope = 'system') => {
    const response = await http.get<SystemdUnitDetail>(
      `/api/systemd/services/${encodeUnit(unit)}`,
      { params: { connectionId, scope } },
    )
    return response.data
  },

  action: async (
    connectionId: string,
    unit: string,
    action: SystemdAction,
    scope: SystemdScope = 'system',
  ) => {
    const response = await http.post<SystemdUnitDetail>(
      `/api/systemd/services/${encodeUnit(unit)}/action`,
      { action },
      { params: { connectionId, scope } },
    )
    return response.data
  },

  daemonReload: async (connectionId: string, scope: SystemdScope = 'system') => {
    const response = await http.post<{ success: boolean }>(
      '/api/systemd/daemon-reload',
      {},
      { params: { connectionId, scope } },
    )
    return response.data
  },

  readUnitFile: async (connectionId: string, unit: string, scope: SystemdScope = 'system') => {
    const response = await http.get<SystemdUnitFileContent>(
      `/api/systemd/services/${encodeUnit(unit)}/unit-file`,
      { params: { connectionId, scope } },
    )
    return response.data
  },

  saveUnitFile: async (
    connectionId: string,
    unit: string,
    content: string,
    options: { scope?: SystemdScope; daemonReload?: boolean } = {},
  ) => {
    const response = await http.put<SystemdUnitFileContent>(
      `/api/systemd/services/${encodeUnit(unit)}/unit-file`,
      { content, daemonReload: options.daemonReload ?? true },
      { params: { connectionId, scope: options.scope ?? 'system' } },
    )
    return response.data
  },

  getLogs: async (
    connectionId: string,
    unit: string,
    options: { scope?: SystemdScope; lines?: number; priority?: string } = {},
  ) => {
    const response = await http.get<SystemdLogSnapshot>(
      `/api/systemd/services/${encodeUnit(unit)}/logs`,
      {
        params: {
          connectionId,
          scope: options.scope ?? 'system',
          lines: options.lines ?? 200,
          ...(options.priority ? { priority: options.priority } : {}),
        },
      },
    )
    return response.data
  },

  async streamLogs(
    connectionId: string,
    unit: string,
    options: { scope?: SystemdScope; lines?: number; priority?: string } = {},
    onEvent: (event: SystemdLogStreamEvent) => void,
    signal?: AbortSignal,
  ) {
    const query = new URLSearchParams({
      connectionId,
      scope: options.scope ?? 'system',
      lines: String(options.lines ?? 100),
    })
    if (options.priority) {
      query.set('priority', options.priority)
    }

    const response = await fetch(
      `/api/systemd/services/${encodeUnit(unit)}/logs/stream?${query}`,
      {
        credentials: 'same-origin',
        headers: { Accept: 'text/event-stream' },
        signal,
      },
    )

    if (!response.ok) {
      const body = await response.text()
      let message = body || `获取实时日志失败 (${response.status})`
      try {
        const parsed = JSON.parse(body) as { message?: string }
        message = parsed.message || message
      } catch {
        // Keep plain text response.
      }
      throw new Error(message)
    }
    if (!response.body) {
      throw new Error('浏览器未提供流式响应。')
    }

    let streamError: string | undefined
    await consumeServerSentEvents(response.body, (raw) => {
      try {
        const parsed = JSON.parse(raw.data) as Record<string, unknown>
        if (raw.event === 'connected') {
          onEvent({
            event: 'connected',
            data: {
              unit: String(parsed.unit ?? unit),
              scope: (parsed.scope === 'user' ? 'user' : 'system') as SystemdScope,
            },
          })
        } else if (raw.event === 'log') {
          onEvent({ event: 'log', data: { text: String(parsed.text ?? '') } })
        } else if (raw.event === 'done') {
          onEvent({ event: 'done', data: { ok: Boolean(parsed.ok ?? true) } })
        } else if (raw.event === 'error') {
          const message = String(parsed.message ?? '实时日志流异常')
          streamError = message
          onEvent({ event: 'error', data: { message } })
        }
      } catch {
        // Ignore malformed SSE frame.
      }
    })

    if (streamError) {
      throw new Error(streamError)
    }
  },

  closeSession: async (connectionId: string) => {
    const response = await http.delete<{ success: boolean }>('/api/systemd/session', {
      params: { connectionId },
    })
    return response.data
  },
}
