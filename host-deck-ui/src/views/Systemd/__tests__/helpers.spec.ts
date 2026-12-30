import { describe, expect, it } from 'vitest'
import type { SystemdUnitSummary } from '@/api/systemd'
import {
  classifyJournalLine,
  filterSystemdUnits,
  formatCpuDuration,
  formatMemoryBytes,
  serviceStatusMeta,
  sortSystemdUnits,
  splitServiceName,
  unitFileStateMeta,
} from '../helpers'

const sampleUnits: SystemdUnitSummary[] = [
  {
    name: 'worker.service',
    loadState: 'loaded',
    activeState: 'failed',
    subState: 'failed',
    unitFileState: 'enabled',
    description: 'Background Worker',
    isCritical: false,
  },
  {
    name: 'nginx.service',
    loadState: 'loaded',
    activeState: 'active',
    subState: 'running',
    unitFileState: 'enabled',
    description: 'Nginx HTTP Server',
    isCritical: false,
  },
  {
    name: 'postgresql.service',
    loadState: 'loaded',
    activeState: 'inactive',
    subState: 'dead',
    unitFileState: 'disabled',
    description: 'PostgreSQL Database',
    isCritical: false,
  },
  {
    name: 'sshd.service',
    loadState: 'loaded',
    activeState: 'active',
    subState: 'running',
    unitFileState: 'static',
    description: 'OpenSSH Daemon',
    isCritical: true,
  },
]

describe('Systemd helpers', () => {
  it('splits .service suffix cleanly', () => {
    expect(splitServiceName('nginx.service')).toEqual({ base: 'nginx', suffix: '.service' })
    expect(splitServiceName('custom')).toEqual({ base: 'custom', suffix: '' })
  })

  it('classifies service status and unit file states', () => {
    expect(serviceStatusMeta('failed', 'failed').tone).toBe('error')
    expect(serviceStatusMeta('active', 'running')).toMatchObject({ label: '运行中', tone: 'success' })
    expect(serviceStatusMeta('inactive', 'dead').tone).toBe('neutral')

    expect(unitFileStateMeta('enabled')).toMatchObject({ enabled: true, canToggle: true })
    expect(unitFileStateMeta('disabled')).toMatchObject({ enabled: false, canToggle: true })
    expect(unitFileStateMeta('static')).toMatchObject({ enabled: false, canToggle: false })
  })

  it('filters and sorts systemd units', () => {
    expect(filterSystemdUnits(sampleUnits, { keyword: '', quick: 'failed' }).map((u) => u.name)).toEqual([
      'worker.service',
    ])
    expect(filterSystemdUnits(sampleUnits, { keyword: '', quick: 'active' }).map((u) => u.name)).toEqual([
      'nginx.service',
      'sshd.service',
    ])
    expect(filterSystemdUnits(sampleUnits, { keyword: 'database', quick: 'all' }).map((u) => u.name)).toEqual([
      'postgresql.service',
    ])

    expect(sortSystemdUnits(sampleUnits, 'status', 'asc').map((u) => u.name)).toEqual([
      'worker.service',
      'nginx.service',
      'sshd.service',
      'postgresql.service',
    ])
    expect(sortSystemdUnits(sampleUnits, 'name', 'asc').map((u) => u.name)).toEqual([
      'nginx.service',
      'postgresql.service',
      'sshd.service',
      'worker.service',
    ])
  })

  it('formats memory, CPU duration, and classifies journal log severity', () => {
    expect(formatMemoryBytes(null)).toBe('—')
    expect(formatMemoryBytes(512)).toBe('512 B')
    expect(formatMemoryBytes(24 * 1024 * 1024)).toBe('24.0 MB')
    expect(formatMemoryBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB')

    expect(formatCpuDuration(null)).toBe('—')
    expect(formatCpuDuration(450_000_000)).toBe('450 ms')
    expect(formatCpuDuration(12_500_000_000)).toBe('12.5 s')
    expect(formatCpuDuration(135_000_000_000)).toBe('2m 15s')

    expect(classifyJournalLine('2026-12-30 ERROR failed to bind port')).toBe('error')
    expect(classifyJournalLine('2026-12-30 WARN retrying upstream')).toBe('warning')
    expect(classifyJournalLine('2026-12-30 Started Nginx HTTP Server')).toBe('normal')
  })
})
