import type { ProcessInfo } from '@/api/process'

export type ProcessQuickFilter = 'all' | 'running' | 'highLoad' | 'abnormal'
export type ProcessSortKey = 'cpu' | 'memory' | 'rss' | 'pid' | 'name'
export type ProcessSortDirection = 'asc' | 'desc'

export interface ProcessFilterState {
  keyword: string
  quick: ProcessQuickFilter
  user: string
}

export function extractProcessName(command: string): string {
  const trimmed = command.trim()
  if (!trimmed) return 'unknown'
  if (trimmed.startsWith('[') && trimmed.includes(']')) {
    return trimmed.slice(0, trimmed.indexOf(']') + 1)
  }
  const firstToken = trimmed.split(/\s+/)[0] ?? trimmed
  const cleaned = firstToken.replace(/:$/, '')
  const segments = cleaned.split('/').filter(Boolean)
  return segments.length ? segments[segments.length - 1]! : cleaned
}

export function processStateMeta(stat: string) {
  const raw = stat.trim()
  const primary = raw.charAt(0).toUpperCase()
  const modifiers: string[] = []
  const rest = raw.slice(1)
  if (rest.includes('+')) modifiers.push('前台')
  if (rest.includes('l')) modifiers.push('多线程')
  if (rest.includes('s')) modifiers.push('会话主进程')
  if (rest.includes('<')) modifiers.push('高优先级')
  if (rest.includes('N')) modifiers.push('低优先级')

  let label = '休眠'
  let tone: 'success' | 'warning' | 'error' | 'neutral' = 'neutral'
  if (primary === 'R') {
    label = '运行中'
    tone = 'success'
  } else if (primary === 'Z') {
    label = '僵尸进程'
    tone = 'error'
  } else if (primary === 'D') {
    label = '不可中断'
    tone = 'warning'
  } else if (primary === 'T' || primary === 't') {
    label = '已暂停'
    tone = 'warning'
  } else if (primary === 'I') {
    label = '空闲内核'
    tone = 'neutral'
  }

  return {
    primary,
    label,
    tone,
    detail: modifiers.length ? `${label} · ${modifiers.join(' / ')}` : label,
  }
}

export function isHighLoadProcess(item: ProcessInfo): boolean {
  return item.cpu >= 5 || item.memory >= 5
}

export function isAbnormalProcess(item: ProcessInfo): boolean {
  const primary = item.stat.trim().charAt(0).toUpperCase()
  return primary === 'Z' || primary === 'D'
}

export function formatRssKb(rssKb: number): string {
  if (!Number.isFinite(rssKb) || rssKb < 0) return '0 KB'
  if (rssKb < 1024) return `${Math.round(rssKb)} KB`
  const mb = rssKb / 1024
  if (mb < 1024) return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

export function filterProcesses(
  items: ProcessInfo[],
  filters: ProcessFilterState,
): ProcessInfo[] {
  const query = filters.keyword.trim().toLowerCase()
  return items.filter((item) => {
    if (filters.user && item.user !== filters.user) {
      return false
    }
    if (filters.quick === 'running' && item.stat.trim().charAt(0).toUpperCase() !== 'R') {
      return false
    }
    if (filters.quick === 'highLoad' && !isHighLoadProcess(item)) {
      return false
    }
    if (filters.quick === 'abnormal' && !isAbnormalProcess(item)) {
      return false
    }
    if (!query) {
      return true
    }

    return [
      String(item.pid),
      item.user,
      item.stat,
      item.start,
      item.time,
      item.command,
    ].some((value) => value.toLowerCase().includes(query))
  })
}

export function sortProcesses(
  items: ProcessInfo[],
  sortKey: ProcessSortKey,
  direction: ProcessSortDirection,
): ProcessInfo[] {
  const factor = direction === 'asc' ? 1 : -1
  return [...items].sort((left, right) => {
    let cmp = 0
    if (sortKey === 'cpu') {
      cmp = left.cpu - right.cpu
    } else if (sortKey === 'memory') {
      cmp = left.memory - right.memory
    } else if (sortKey === 'rss') {
      cmp = left.rss - right.rss
    } else if (sortKey === 'pid') {
      cmp = left.pid - right.pid
    } else {
      cmp = extractProcessName(left.command)
        .toLowerCase()
        .localeCompare(extractProcessName(right.command).toLowerCase())
    }
    if (cmp !== 0) return cmp * factor
    return left.pid - right.pid
  })
}
