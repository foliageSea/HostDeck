import type { SystemdUnitSummary } from '@/api/systemd'

export type SystemdQuickFilter = 'all' | 'active' | 'failed' | 'enabled'
export type SystemdSortKey = 'status' | 'name' | 'autostart'
export type SystemdSortDirection = 'asc' | 'desc'

export interface SystemdFilterState {
  keyword: string
  quick: SystemdQuickFilter
}

export function splitServiceName(name: string): { base: string; suffix: string } {
  if (name.endsWith('.service')) {
    return { base: name.slice(0, -'.service'.length), suffix: '.service' }
  }
  return { base: name, suffix: '' }
}

export function serviceStatusMeta(activeState: string, subState: string) {
  const active = activeState.toLowerCase()
  const sub = subState.toLowerCase()
  if (active === 'failed' || sub === 'failed') {
    return { label: '异常失败', tone: 'error' as const, rank: 0 }
  }
  if (active === 'active' && sub === 'running') {
    return { label: '运行中', tone: 'success' as const, rank: 1 }
  }
  if (active === 'active') {
    return { label: sub ? `已激活 (${sub})` : '已激活', tone: 'success' as const, rank: 2 }
  }
  if (active === 'activating' || active === 'reloading' || active === 'deactivating') {
    return { label: active === 'reloading' ? '重载中' : '切换中', tone: 'warning' as const, rank: 3 }
  }
  return { label: '已停止', tone: 'neutral' as const, rank: 4 }
}

export function unitFileStateMeta(state: string) {
  const normalized = state.toLowerCase()
  switch (normalized) {
    case 'enabled':
    case 'enabled-runtime':
      return { label: '自启', enabled: true, canToggle: true, rank: 0 }
    case 'disabled':
      return { label: '手动', enabled: false, canToggle: true, rank: 1 }
    case 'static':
      return { label: '静态', enabled: false, canToggle: false, rank: 2 }
    case 'indirect':
      return { label: '间接', enabled: false, canToggle: false, rank: 3 }
    case 'masked':
    case 'masked-runtime':
      return { label: '已屏蔽', enabled: false, canToggle: false, rank: 4 }
    case 'generated':
      return { label: '自动生成', enabled: false, canToggle: false, rank: 5 }
    case 'transient':
      return { label: '临时', enabled: false, canToggle: false, rank: 6 }
    default:
      return { label: '—', enabled: false, canToggle: false, rank: 7 }
  }
}

export function filterSystemdUnits(
  items: SystemdUnitSummary[],
  filters: SystemdFilterState,
): SystemdUnitSummary[] {
  const query = filters.keyword.trim().toLowerCase()
  return items.filter((item) => {
    if (filters.quick === 'active' && item.activeState !== 'active') {
      return false
    }
    if (filters.quick === 'failed' && item.activeState !== 'failed') {
      return false
    }
    if (filters.quick === 'enabled' && !item.unitFileState.startsWith('enabled')) {
      return false
    }
    if (!query) {
      return true
    }
    return [item.name, item.description, item.activeState, item.subState, item.unitFileState].some(
      (field) => field.toLowerCase().includes(query),
    )
  })
}

export function sortSystemdUnits(
  items: SystemdUnitSummary[],
  sortKey: SystemdSortKey,
  direction: SystemdSortDirection,
): SystemdUnitSummary[] {
  const factor = direction === 'asc' ? 1 : -1
  return [...items].sort((left, right) => {
    let cmp = 0
    if (sortKey === 'status') {
      cmp =
        serviceStatusMeta(left.activeState, left.subState).rank -
        serviceStatusMeta(right.activeState, right.subState).rank
    } else if (sortKey === 'autostart') {
      cmp =
        unitFileStateMeta(left.unitFileState).rank - unitFileStateMeta(right.unitFileState).rank
    } else {
      cmp = left.name.toLowerCase().localeCompare(right.name.toLowerCase())
    }
    if (cmp !== 0) return cmp * factor
    return left.name.toLowerCase().localeCompare(right.name.toLowerCase())
  })
}

export function formatMemoryBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

export function formatCpuDuration(nsec: number | null | undefined): string {
  if (nsec === null || nsec === undefined || !Number.isFinite(nsec)) return '—'
  const seconds = nsec / 1e9
  if (seconds < 1) return `${Math.round(nsec / 1e6)} ms`
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  const minutes = Math.floor(seconds / 60)
  const remSeconds = Math.round(seconds % 60)
  if (minutes < 60) return `${minutes}m ${remSeconds}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

export function classifyJournalLine(line: string): 'error' | 'warning' | 'normal' {
  if (/\b(error|failed|fatal|panic|crit|emerg|alert|exception|traceback)\b/i.test(line)) {
    return 'error'
  }
  if (/\b(warn|warning|deprecated|retry|timeout)\b/i.test(line)) {
    return 'warning'
  }
  return 'normal'
}
