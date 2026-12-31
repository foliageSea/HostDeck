import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FirewallSnapshot } from '@/api/firewall'
import type { PortForwardRule } from '@/api/port-forward'
import type { ListeningPort } from '@/api/ports'
import {
  ensurePortHttpForward,
  filterFirewallRules,
  filterListeningPorts,
  findMatchingPortForwards,
  formatListeningEndpoint,
  portRowKey,
  resolveForwardTargetHost,
  resolvePortFirewallStatus,
  sortListeningPorts,
  suggestForwardName,
} from '../helpers'

const { listMock, createMock, startMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  createMock: vi.fn(),
  startMock: vi.fn(),
}))

vi.mock('@/api/port-forward', () => ({
  portForwardApi: {
    list: listMock,
    create: createMock,
    start: startMock,
  },
}))

const samplePorts: ListeningPort[] = [
  {
    protocol: 'tcp',
    ipVersion: 4,
    address: '0.0.0.0',
    port: 8080,
    exposure: 'all',
    state: 'LISTEN',
    pid: 2100,
    processName: 'docker-proxy',
    user: 'root',
    command: '/usr/bin/docker-proxy -host-port 8080',
    dockerContainer: {
      id: 'abc123',
      name: 'web-nginx',
      image: 'nginx:alpine',
      state: 'running',
      containerPort: 80,
    },
  },
  {
    protocol: 'tcp',
    ipVersion: 6,
    address: '::1',
    port: 6379,
    exposure: 'loopback',
    state: 'LISTEN',
    pid: 1100,
    processName: 'redis-server',
    user: 'redis',
    command: '/usr/bin/redis-server ::1:6379',
    dockerContainer: null,
  },
  {
    protocol: 'udp',
    ipVersion: 4,
    address: '127.0.0.53',
    port: 53,
    exposure: 'loopback',
    state: 'UNCONN',
    pid: 412,
    processName: 'systemd-resolve',
    user: 'systemd-resolve',
    command: '/lib/systemd/systemd-resolved',
    dockerContainer: null,
  },
  {
    protocol: 'tcp',
    ipVersion: 4,
    address: '192.168.1.10',
    port: 9090,
    exposure: 'specific',
    state: 'LISTEN',
    pid: null,
    processName: null,
    user: null,
    command: null,
    dockerContainer: null,
  },
]

describe('Ports helpers', () => {
  beforeEach(() => {
    listMock.mockReset()
    createMock.mockReset()
    startMock.mockReset()
  })

  it('formats IPv4 and IPv6 listening endpoints', () => {
    expect(formatListeningEndpoint(samplePorts[0]!)).toBe('0.0.0.0:8080')
    expect(formatListeningEndpoint(samplePorts[1]!)).toBe('[::1]:6379')
  })

  it('resolves forward target host safely for wildcard, IPv6, and specific IPv4', () => {
    expect(resolveForwardTargetHost(samplePorts[0]!)).toBe('127.0.0.1')
    expect(resolveForwardTargetHost(samplePorts[1]!)).toBe('127.0.0.1')
    expect(resolveForwardTargetHost(samplePorts[2]!)).toBe('127.0.0.53')
    expect(resolveForwardTargetHost(samplePorts[3]!)).toBe('192.168.1.10')
  })

  it('suggests forward names preferring container name then process name', () => {
    expect(suggestForwardName(samplePorts[0]!)).toBe('web-nginx:8080')
    expect(suggestForwardName(samplePorts[1]!)).toBe('redis-server:6379')
    expect(suggestForwardName(samplePorts[3]!)).toBe('port-9090')
  })

  it('filters by protocol, exposure, source, and keyword', () => {
    expect(
      filterListeningPorts(samplePorts, {
        keyword: '',
        protocol: 'udp',
        exposure: 'any',
        source: 'any',
      }),
    ).toHaveLength(1)

    expect(
      filterListeningPorts(samplePorts, {
        keyword: '',
        protocol: 'any',
        exposure: 'all',
        source: 'any',
      }).map((item) => item.port),
    ).toEqual([8080])

    expect(
      filterListeningPorts(samplePorts, {
        keyword: '',
        protocol: 'any',
        exposure: 'any',
        source: 'docker',
      }).map((item) => item.port),
    ).toEqual([8080])

    expect(
      filterListeningPorts(samplePorts, {
        keyword: 'nginx',
        protocol: 'any',
        exposure: 'any',
        source: 'any',
      }).map((item) => item.port),
    ).toEqual([8080])
  })

  it('matches existing TCP port forward rules for a listening port', () => {
    const rules: PortForwardRule[] = [
      {
        id: 1,
        name: 'web',
        protocol: 'http',
        accessPath: '/port-forward/1/',
        enabled: true,
        bindHost: '127.0.0.1',
        localPort: 0,
        remoteHost: '127.0.0.1',
        remotePort: 8080,
        status: 'running',
      },
      {
        id: 2,
        name: 'prom',
        protocol: 'tcp',
        enabled: true,
        bindHost: '127.0.0.1',
        localPort: 19090,
        remoteHost: '192.168.1.10',
        remotePort: 9090,
        status: 'running',
      },
    ]

    expect(findMatchingPortForwards(samplePorts[0]!, rules).map((r) => r.id)).toEqual([1])
    expect(findMatchingPortForwards(samplePorts[3]!, rules).map((r) => r.id)).toEqual([2])
    expect(findMatchingPortForwards(samplePorts[2]!, rules)).toEqual([])
  })

  it('sorts listening ports by port, exposure risk, and owner name', () => {
    expect(sortListeningPorts(samplePorts, 'port', 'asc').map((item) => item.port)).toEqual([
      53, 6379, 8080, 9090,
    ])
    expect(sortListeningPorts(samplePorts, 'port', 'desc').map((item) => item.port)).toEqual([
      9090, 8080, 6379, 53,
    ])
    expect(sortListeningPorts(samplePorts, 'exposure', 'asc').map((item) => item.exposure)).toEqual(
      ['all', 'specific', 'loopback', 'loopback'],
    )
    expect(sortListeningPorts(samplePorts, 'owner', 'asc').map((item) => item.port)).toEqual([
      6379, 53, 8080, 9090,
    ])
    expect(portRowKey(samplePorts[0]!)).toBe('tcp-4-0.0.0.0-8080')
  })

  it('resolves per-port firewall status and filters firewall rules', () => {
    const fw: FirewallSnapshot = {
      backend: 'ufw',
      available: true,
      active: true,
      defaultIncoming: 'deny',
      defaultOutgoing: 'allow',
      activeZone: null,
      zones: [],
      sshPort: 22,
      sshPortAllowed: true,
      dockerRunning: true,
      isRoot: true,
      usedSudo: false,
      canManage: true,
      rules: [
        {
          id: '1',
          backend: 'ufw',
          kind: 'port',
          action: 'allow',
          direction: 'in',
          port: '8080',
          protocol: 'tcp',
          service: null,
          source: 'Anywhere',
          ipv6: false,
          comment: 'Web',
          raw: '[1] 8080/tcp ALLOW IN Anywhere',
          isSshProtected: false,
        },
        {
          id: '2',
          backend: 'ufw',
          kind: 'port',
          action: 'deny',
          direction: 'in',
          port: '9090',
          protocol: 'tcp',
          service: null,
          source: 'Anywhere',
          ipv6: false,
          comment: 'Metrics',
          raw: '[2] 9090/tcp DENY IN Anywhere',
          isSshProtected: false,
        },
      ],
    }

    expect(resolvePortFirewallStatus(samplePorts[0]!, fw)).toBe('allowed')
    expect(resolvePortFirewallStatus(samplePorts[1]!, fw)).toBe('loopback')
    expect(resolvePortFirewallStatus(samplePorts[3]!, fw)).toBe('blocked')
    expect(resolvePortFirewallStatus(samplePorts[0]!, { ...fw, active: false })).toBe('inactive')

    expect(filterFirewallRules(fw.rules, { keyword: '', action: 'allow' }).map((r) => r.id)).toEqual(['1'])
    expect(filterFirewallRules(fw.rules, { keyword: 'metrics', action: 'any' }).map((r) => r.id)).toEqual(['2'])
  })

  it('reuses running HTTP forward or starts/creates when needed', async () => {
    const runningRule: PortForwardRule = {
      id: 10,
      name: 'web-nginx:8080',
      protocol: 'http',
      accessPath: '/port-forward/10/',
      enabled: true,
      bindHost: '127.0.0.1',
      localPort: 0,
      remoteHost: '127.0.0.1',
      remotePort: 8080,
      status: 'running',
    }
    listMock.mockResolvedValueOnce([runningRule])
    const reused = await ensurePortHttpForward('conn-1', samplePorts[0]!)
    expect(reused).toEqual(runningRule)
    expect(createMock).not.toHaveBeenCalled()
    expect(startMock).not.toHaveBeenCalled()

    listMock.mockResolvedValueOnce([])
    createMock.mockResolvedValueOnce(runningRule)
    const created = await ensurePortHttpForward('conn-1', samplePorts[0]!)
    expect(created).toEqual(runningRule)
    expect(createMock).toHaveBeenCalledWith({
      protocol: 'http',
      name: 'web-nginx:8080',
      enabled: true,
      connectionId: 'conn-1',
      remoteHost: '127.0.0.1',
      remotePort: 8080,
    })
  })
})
