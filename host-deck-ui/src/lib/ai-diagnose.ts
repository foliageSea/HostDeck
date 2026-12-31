import type { Terminal } from '@xterm/xterm'
import type { DockerContainer } from '@/api/docker'
import type { RealtimeLogItem } from '@/api/logs'
import type { SystemdScope, SystemdUnitDetail, SystemdUnitSummary } from '@/api/systemd'
import { stripAnsi } from '@/lib/ansi'

export type AiDiagnoseSource =
  | 'terminal'
  | 'docker'
  | 'docker-logs'
  | 'dashboard'
  | 'systemd'
  | 'realtime-logs'

export interface AiDiagnoseRequest {
  source: AiDiagnoseSource
  title: string
  prompt: string
  autoSend?: boolean
}

export interface DesktopWindowOpener {
  openWindow: (appId: 'ai-agent', props?: Record<string, unknown>) => string | undefined
  updateWindowProps: (windowId: string, props: Record<string, unknown>) => void
}

const MAX_SNIPPET_CHARS = 3600

export function truncateContextSnippet(raw: string, maxChars = MAX_SNIPPET_CHARS): string {
  const cleaned = stripAnsi(raw).replace(/\r\n/g, '\n').trim()
  if (cleaned.length <= maxChars) return cleaned
  return `…（已省略前文）\n${cleaned.slice(-maxChars)}`
}

export function extractTerminalContext(
  terminal: Pick<Terminal, 'hasSelection' | 'getSelection' | 'buffer'> | null | undefined,
  maxLines = 60,
): { text: string; isSelection: boolean } {
  if (!terminal) return { text: '', isSelection: false }
  if (terminal.hasSelection()) {
    const selected = terminal.getSelection().trim()
    if (selected) {
      return { text: truncateContextSnippet(selected), isSelection: true }
    }
  }

  const active = terminal.buffer?.active
  if (!active) return { text: '', isSelection: false }

  const lines: string[] = []
  for (let i = active.length - 1; i >= 0 && lines.length < maxLines; i -= 1) {
    const line = active.getLine(i)
    if (!line) continue
    const text = line.translateToString(true)
    if (!lines.length && !text.trim()) continue
    lines.push(text)
  }

  return {
    text: truncateContextSnippet(lines.reverse().join('\n')),
    isSelection: false,
  }
}

export function buildTerminalDiagnosePrompt(params: {
  text: string
  isSelection: boolean
  cwd?: string
}): string {
  const parts = [
    params.isSelection
      ? '请帮我排查以下终端选中输出中的报错原因，并给出具体修复步骤：'
      : '请帮我分析以下终端最近输出中的报错或异常，定位根因并给出修复建议：',
  ]
  if (params.cwd) {
    parts.push(`当前目录：\`${params.cwd}\``)
  }
  parts.push(`\`\`\`text\n${truncateContextSnippet(params.text)}\n\`\`\``)
  return parts.join('\n\n')
}

export function isAbnormalDockerContainer(container: DockerContainer): boolean {
  const state = container.state.toLowerCase()
  const status = container.status.toLowerCase()
  if (state === 'restarting' || state === 'dead') return true
  if (state === 'exited') {
    const codeMatch = status.match(/exited\s*\((\d+)\)/i)
    if (!codeMatch) return true
    return Number(codeMatch[1]) !== 0
  }
  return false
}

export function buildDockerContainerDiagnosePrompt(params: {
  container: DockerContainer
  recentLogs?: string
}): string {
  const { container, recentLogs } = params
  const metaLines = [
    `- 容器名称：${container.name}`,
    `- 容器 ID：${container.id.slice(0, 12)}`,
    `- 镜像：${container.image}`,
    `- 状态：${container.state}（${container.status || '-'}）`,
    ...(container.composeProject ? [`- Compose 项目：${container.composeProject}`] : []),
    ...(container.ports.length ? [`- 端口映射：${container.ports.join(', ')}`] : []),
  ]

  const parts = [
    `Docker 容器 \`${container.name}\` 状态异常，请结合以下信息分析退出/异常根因并给出排查与修复建议：`,
    metaLines.join('\n'),
  ]

  if (recentLogs?.trim()) {
    parts.push(`最近容器日志：\n\`\`\`text\n${truncateContextSnippet(recentLogs, 3200)}\n\`\`\``)
  } else {
    parts.push('如需要更多信息，请通过工具查看容器日志、配置或宿主机资源状态。')
  }

  return parts.join('\n\n')
}

export function buildDockerLogsDiagnosePrompt(params: {
  containerName: string
  containerId: string
  logs: string
}): string {
  return [
    `请帮我分析 Docker 容器 \`${params.containerName}\`（${params.containerId.slice(0, 12)}）的以下日志，定位报错原因并给出修复方案：`,
    `\`\`\`text\n${truncateContextSnippet(params.logs, 3600)}\n\`\`\``,
  ].join('\n\n')
}

export interface DashboardAnomalyItem {
  label: string
  detail: string
  severity: 'warning' | 'error'
}

export function detectDashboardAnomalies(params: {
  cpuUsage: number
  ramPercent: number
  disks: Array<{ mountpoint: string; usagePercent: number; used: number; total: number }>
  rootDiskPercent?: number | null
}): DashboardAnomalyItem[] {
  const anomalies: DashboardAnomalyItem[] = []
  if (params.cpuUsage >= 80) {
    anomalies.push({
      label: `CPU ${params.cpuUsage.toFixed(1)}%`,
      detail: `CPU 使用率偏高（${params.cpuUsage.toFixed(1)}%）`,
      severity: params.cpuUsage >= 92 ? 'error' : 'warning',
    })
  }
  if (params.ramPercent >= 85) {
    anomalies.push({
      label: `内存 ${params.ramPercent.toFixed(1)}%`,
      detail: `内存占用偏高（${params.ramPercent.toFixed(1)}%）`,
      severity: params.ramPercent >= 95 ? 'error' : 'warning',
    })
  }

  if (params.disks.length) {
    for (const disk of params.disks) {
      if (disk.usagePercent >= 85) {
        anomalies.push({
          label: `磁盘 ${disk.mountpoint} ${disk.usagePercent.toFixed(0)}%`,
          detail: `挂载点 ${disk.mountpoint} 磁盘占用 ${disk.usagePercent.toFixed(1)}%`,
          severity: disk.usagePercent >= 95 ? 'error' : 'warning',
        })
      }
    }
  } else if (params.rootDiskPercent != null && params.rootDiskPercent >= 85) {
    anomalies.push({
      label: `根目录 ${params.rootDiskPercent.toFixed(0)}%`,
      detail: `根目录磁盘占用 ${params.rootDiskPercent.toFixed(1)}%`,
      severity: params.rootDiskPercent >= 95 ? 'error' : 'warning',
    })
  }

  return anomalies
}

export function buildDashboardDiagnosePrompt(params: {
  hostname?: string
  distribution?: string
  cpuUsage: number
  cpuLoad: string
  ramPercent: number
  ramDetail: string
  anomalies: DashboardAnomalyItem[]
}): string {
  const lines = [
    ...(params.hostname ? [`- 主机：${params.hostname}`] : []),
    ...(params.distribution ? [`- 系统：${params.distribution}`] : []),
    `- CPU 使用率：${params.cpuUsage.toFixed(1)}%（负载：${params.cpuLoad}）`,
    `- 内存占用：${params.ramPercent.toFixed(1)}%（${params.ramDetail}）`,
    ...(params.anomalies.length
      ? [`- 当前告警项：${params.anomalies.map((item) => item.detail).join('；')}`]
      : []),
  ]

  return [
    params.anomalies.length
      ? '当前服务器出现系统资源飙高告警，请帮我排查占用最高的进程、磁盘大文件或异常服务，并给出缓解与优化建议：'
      : '请结合当前服务器运行指标帮我做一次快速性能体检，检查是否存在潜在瓶颈或异常进程：',
    lines.join('\n'),
  ].join('\n\n')
}

export function buildSystemdDiagnosePrompt(params: {
  unit: SystemdUnitSummary
  detail?: SystemdUnitDetail | null
  scope: SystemdScope
  recentErrorLogs?: string
}): string {
  const { unit, detail, scope, recentErrorLogs } = params
  const lines = [
    `- 服务名称：${unit.name}（作用域：${scope}）`,
    `- 当前状态：${detail?.activeState ?? unit.activeState} / ${detail?.subState ?? unit.subState}`,
    ...(detail?.result ? [`- 退出结果：${detail.result}`] : []),
    ...(detail?.fragmentPath ? [`- Unit 路径：${detail.fragmentPath}`] : []),
    ...(detail?.execStart ? [`- 启动命令：\`${detail.execStart}\``] : []),
  ]

  const parts = [
    `Systemd 服务 \`${unit.name}\` 运行异常，请帮我定位失败根因并给出修复方案：`,
    lines.join('\n'),
  ]

  if (recentErrorLogs?.trim()) {
    parts.push(
      `最近 journalctl 错误日志：\n\`\`\`text\n${truncateContextSnippet(recentErrorLogs, 3200)}\n\`\`\``,
    )
  }

  return parts.join('\n\n')
}

export function buildRealtimeLogDiagnosePrompt(item: RealtimeLogItem): string {
  const lines = [
    `- 级别：${item.level.toUpperCase()}`,
    `- Logger：${item.logger}`,
    `- 时间：${item.timestamp}`,
    `- 消息：${item.message}`,
  ]
  const parts = [
    '实时日志中捕获到以下错误/告警记录，请帮我分析可能的原因及排查方向：',
    lines.join('\n'),
  ]
  if (item.error) {
    parts.push(`错误详情：\n\`\`\`text\n${truncateContextSnippet(item.error, 1200)}\n\`\`\``)
  }
  if (item.stackTrace) {
    parts.push(`堆栈信息：\n\`\`\`text\n${truncateContextSnippet(item.stackTrace, 2400)}\n\`\`\``)
  }
  return parts.join('\n\n')
}

export function openAiDiagnose(
  desktopStore: DesktopWindowOpener,
  request: AiDiagnoseRequest,
): void {
  const nextProps = {
    diagnoseRequest: request,
    diagnoseToken: Date.now(),
  }
  const windowId = desktopStore.openWindow('ai-agent', nextProps)
  if (windowId) {
    desktopStore.updateWindowProps(windowId, nextProps)
  }
}
