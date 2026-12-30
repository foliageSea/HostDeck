import { portForwardApi, type PortForwardRule } from '@/api/port-forward'
import type { ListeningPort, PortExposure } from '@/api/ports'

export interface PortFilterState {
  keyword: string
  protocol: 'any' | 'tcp' | 'udp'
  exposure: 'any' | PortExposure
  source: 'any' | 'docker' | 'host'
}

export type PortSortKey = 'port' | 'exposure' | 'owner'
export type PortSortDirection = 'asc' | 'desc'

const IPV4_PATTERN = /^(\d{1,3}\.){3}\d{1,3}$/

export function formatListeningEndpoint(item: ListeningPort): string {
  const host = item.address.includes(':') ? `[${item.address}]` : item.address
  return `${host}:${item.port}`
}

export function resolveForwardTargetHost(item: ListeningPort): string {
  const lower = item.address.trim().toLowerCase()
  const unwrapped = lower.startsWith('::ffff:') ? lower.slice(7) : lower
  if (
    !unwrapped ||
    unwrapped === '0.0.0.0' ||
    unwrapped === '*' ||
    unwrapped === '::' ||
    unwrapped === '::1' ||
    unwrapped === 'localhost'
  ) {
    return '127.0.0.1'
  }
  if (IPV4_PATTERN.test(unwrapped)) {
    return unwrapped
  }
  return '127.0.0.1'
}

export function suggestForwardName(item: ListeningPort): string {
  if (item.dockerContainer?.name) {
    return `${item.dockerContainer.name}:${item.port}`
  }
  if (item.processName) {
    return `${item.processName}:${item.port}`
  }
  return `port-${item.port}`
}

export function findMatchingPortForwards(
  item: ListeningPort,
  rules: PortForwardRule[],
): PortForwardRule[] {
  if (item.protocol !== 'tcp') {
    return []
  }

  const targetHost = resolveForwardTargetHost(item)
  return rules.filter((rule) => {
    if (rule.remotePort !== item.port) {
      return false
    }
    const ruleHost = rule.remoteHost.trim().toLowerCase()
    if (item.exposure === 'all') {
      return ruleHost === '127.0.0.1' || ruleHost === 'localhost' || ruleHost === targetHost
    }
    if (item.exposure === 'loopback') {
      return ruleHost === '127.0.0.1' || ruleHost === 'localhost' || ruleHost === item.address
    }
    return ruleHost === targetHost
  })
}

export function filterListeningPorts(
  items: ListeningPort[],
  filters: PortFilterState,
): ListeningPort[] {
  const query = filters.keyword.trim().toLowerCase()
  return items.filter((item) => {
    if (filters.protocol !== 'any' && item.protocol !== filters.protocol) {
      return false
    }
    if (filters.exposure !== 'any' && item.exposure !== filters.exposure) {
      return false
    }
    if (filters.source === 'docker' && !item.dockerContainer) {
      return false
    }
    if (filters.source === 'host' && item.dockerContainer) {
      return false
    }
    if (!query) {
      return true
    }

    return [
      String(item.port),
      item.address,
      formatListeningEndpoint(item),
      item.protocol,
      `ipv${item.ipVersion}`,
      item.pid !== null ? String(item.pid) : '',
      item.processName ?? '',
      item.user ?? '',
      item.command ?? '',
      item.dockerContainer?.name ?? '',
      item.dockerContainer?.image ?? '',
      item.dockerContainer ? String(item.dockerContainer.containerPort) : '',
    ].some((field) => field.toLowerCase().includes(query))
  })
}

const EXPOSURE_RANK: Record<PortExposure, number> = {
  all: 0,
  specific: 1,
  loopback: 2,
}

export function portRowKey(item: ListeningPort): string {
  return `${item.protocol}-${item.ipVersion}-${item.address}-${item.port}`
}

export function sortListeningPorts(
  items: ListeningPort[],
  sortKey: PortSortKey,
  direction: PortSortDirection,
): ListeningPort[] {
  const factor = direction === 'asc' ? 1 : -1
  return [...items].sort((left, right) => {
    let cmp = 0
    if (sortKey === 'port') {
      cmp = left.port - right.port
    } else if (sortKey === 'exposure') {
      cmp = EXPOSURE_RANK[left.exposure] - EXPOSURE_RANK[right.exposure]
    } else {
      const leftOwner = (left.dockerContainer?.name ?? left.processName ?? '').toLowerCase()
      const rightOwner = (right.dockerContainer?.name ?? right.processName ?? '').toLowerCase()
      if (!leftOwner && rightOwner) cmp = 1
      else if (leftOwner && !rightOwner) cmp = -1
      else cmp = leftOwner.localeCompare(rightOwner)
    }

    if (cmp !== 0) return cmp * factor
    if (left.port !== right.port) return left.port - right.port
    if (left.protocol !== right.protocol) return left.protocol.localeCompare(right.protocol)
    return left.address.localeCompare(right.address)
  })
}

const pendingHttpForwards = new Map<string, Promise<PortForwardRule>>()

export function ensurePortHttpForward(
  connectionId: string,
  item: ListeningPort,
): Promise<PortForwardRule> {
  const remoteHost = resolveForwardTargetHost(item)
  const key = JSON.stringify([remoteHost, item.port])
  const pending = pendingHttpForwards.get(key)
  if (pending) {
    return pending
  }

  const task = (async () => {
    const rules = await portForwardApi.list()
    const existing = rules.find(
      (rule) =>
        rule.protocol === 'http' &&
        rule.remoteHost === remoteHost &&
        rule.remotePort === item.port,
    )
    if (existing && existing.status === 'running') {
      return existing
    }
    if (existing) {
      return portForwardApi.start(existing.id, connectionId)
    }
    return portForwardApi.create({
      protocol: 'http',
      name: suggestForwardName(item),
      enabled: true,
      connectionId,
      remoteHost,
      remotePort: item.port,
    })
  })().finally(() => pendingHttpForwards.delete(key))

  pendingHttpForwards.set(key, task)
  return task
}
