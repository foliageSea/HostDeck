import { http } from '@/lib/http'

export type FirewallBackend = 'ufw' | 'firewalld' | 'none'
export type FirewallAction = 'allow' | 'deny' | 'reject' | 'limit'
export type FirewallProtocol = 'tcp' | 'udp' | 'any'

export interface FirewallRule {
  id: string
  backend: FirewallBackend
  kind: 'port' | 'service' | 'rich' | 'raw'
  action: FirewallAction
  direction: 'in' | 'out'
  port: string | null
  protocol: FirewallProtocol
  service: string | null
  source: string
  ipv6: boolean
  comment: string | null
  raw: string
  isSshProtected: boolean
}

export interface FirewallSnapshot {
  backend: FirewallBackend
  available: boolean
  unavailableReason?: string | null
  active: boolean
  defaultIncoming: string | null
  defaultOutgoing: string | null
  activeZone: string | null
  zones: string[]
  sshPort: number
  sshPortAllowed: boolean
  dockerRunning: boolean
  isRoot: boolean
  usedSudo: boolean
  canManage: boolean
  rules: FirewallRule[]
}

export interface FirewallRulePayload {
  action: FirewallAction
  port?: string
  protocol: FirewallProtocol
  service?: string
  source?: string
  comment?: string
  zone?: string
  force?: boolean
}

export interface FirewallRuleDeletePayload {
  id: string
  kind: string
  port?: string | null
  protocol?: string | null
  service?: string | null
  raw?: string | null
  zone?: string | null
  force?: boolean
}

export const firewallApi = {
  status: async (connectionId: string, zone?: string) => {
    const response = await http.get<FirewallSnapshot>('/api/firewall/status', {
      params: { connectionId, ...(zone ? { zone } : {}) },
    })
    return response.data
  },

  toggle: async (
    connectionId: string,
    payload: { enabled: boolean; ensureSshAllowed?: boolean; zone?: string },
  ) => {
    const response = await http.post<FirewallSnapshot>('/api/firewall/toggle', payload, {
      params: { connectionId },
    })
    return response.data
  },

  addRule: async (connectionId: string, payload: FirewallRulePayload) => {
    const response = await http.post<FirewallSnapshot>('/api/firewall/rules', payload, {
      params: { connectionId },
    })
    return response.data
  },

  deleteRule: async (connectionId: string, payload: FirewallRuleDeletePayload) => {
    const response = await http.post<FirewallSnapshot>('/api/firewall/rules/delete', payload, {
      params: { connectionId },
    })
    return response.data
  },

  closeSession: async (connectionId: string) => {
    const response = await http.delete<{ success: boolean }>('/api/firewall/session', {
      params: { connectionId },
    })
    return response.data
  },
}
