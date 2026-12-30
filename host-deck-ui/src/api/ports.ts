import { http } from '@/lib/http'

export type PortExposure = 'loopback' | 'all' | 'specific'

export interface PortDockerContainer {
  id: string
  name: string
  image: string
  state: string
  containerPort: number
}

export interface ListeningPort {
  protocol: 'tcp' | 'udp'
  ipVersion: 4 | 6
  address: string
  port: number
  exposure: PortExposure
  state: string
  pid: number | null
  processName: string | null
  user: string | null
  command: string | null
  dockerContainer: PortDockerContainer | null
}

export interface ListeningPortSnapshot {
  items: ListeningPort[]
  source: 'ss' | 'netstat'
  isRoot: boolean
  usedSudo: boolean
  processVisibilityLimited: boolean
  dockerEnriched: boolean
}

export const portApi = {
  list: async (connectionId: string) => {
    const response = await http.get<ListeningPortSnapshot>('/api/ports', {
      params: { connectionId },
    })
    return response.data
  },
  closeSession: async (connectionId: string) => {
    const response = await http.delete<{ success: boolean }>('/api/ports/session', {
      params: { connectionId },
    })
    return response.data
  },
}
