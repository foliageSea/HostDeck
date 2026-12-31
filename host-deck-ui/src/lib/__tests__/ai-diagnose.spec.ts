import { describe, expect, it, vi } from 'vitest'
import type { DockerContainer } from '@/api/docker'
import type { RealtimeLogItem } from '@/api/logs'
import type { SystemdUnitSummary } from '@/api/systemd'
import {
  buildDashboardDiagnosePrompt,
  buildDockerContainerDiagnosePrompt,
  buildRealtimeLogDiagnosePrompt,
  buildSystemdDiagnosePrompt,
  buildTerminalDiagnosePrompt,
  detectDashboardAnomalies,
  extractTerminalContext,
  isAbnormalDockerContainer,
  openAiDiagnose,
  truncateContextSnippet,
} from '../ai-diagnose'

describe('ai-diagnose helpers', () => {
  it('strips ANSI codes and truncates long snippets from the tail', () => {
    const raw = `\x1b[31mERROR\x1b[0m ${'a'.repeat(500)}`
    const result = truncateContextSnippet(raw, 120)
    expect(result).not.toContain('\x1b')
    expect(result).toContain('已省略前文')
    expect(result.length).toBeLessThan(150)
  })

  it('extracts selection first or falls back to terminal buffer tail lines', () => {
    const withSelection = extractTerminalContext({
      hasSelection: () => true,
      getSelection: () => 'bash: foo: command not found',
      buffer: { active: { length: 0, getLine: () => undefined } } as never,
    })
    expect(withSelection).toEqual({
      text: 'bash: foo: command not found',
      isSelection: true,
    })

    const bufferLines = ['line-1', 'Error: EACCES permission denied', '']
    const fromBuffer = extractTerminalContext({
      hasSelection: () => false,
      getSelection: () => '',
      buffer: {
        active: {
          length: bufferLines.length,
          getLine: (index: number) => ({
            translateToString: () => bufferLines[index] ?? '',
          }),
        },
      } as never,
    })
    expect(fromBuffer.isSelection).toBe(false)
    expect(fromBuffer.text).toContain('Error: EACCES permission denied')
  })

  it('detects abnormal Docker containers and builds diagnostic prompts', () => {
    const exitedBad: DockerContainer = {
      id: 'abcdef1234567890',
      name: 'api-server',
      image: 'node:22',
      state: 'exited',
      status: 'Exited (137) 2 minutes ago',
      ports: ['0.0.0.0:3000->3000/tcp'],
      networks: [],
    }
    const exitedClean: DockerContainer = {
      ...exitedBad,
      status: 'Exited (0) 5 minutes ago',
    }
    const restarting: DockerContainer = {
      ...exitedBad,
      state: 'restarting',
      status: 'Restarting (1) 3 seconds ago',
    }

    expect(isAbnormalDockerContainer(exitedBad)).toBe(true)
    expect(isAbnormalDockerContainer(exitedClean)).toBe(false)
    expect(isAbnormalDockerContainer(restarting)).toBe(true)

    const prompt = buildDockerContainerDiagnosePrompt({
      container: exitedBad,
      recentLogs: 'FATAL ERROR: JavaScript heap out of memory',
    })
    expect(prompt).toContain('api-server')
    expect(prompt).toContain('Exited (137)')
    expect(prompt).toContain('heap out of memory')
  })

  it('detects high CPU, memory, and disk anomalies on dashboard', () => {
    const anomalies = detectDashboardAnomalies({
      cpuUsage: 94.2,
      ramPercent: 88.5,
      disks: [
        { mountpoint: '/', usagePercent: 96, used: 96, total: 100 },
        { mountpoint: '/data', usagePercent: 40, used: 40, total: 100 },
      ],
    })
    expect(anomalies).toHaveLength(3)
    expect(anomalies[0]).toMatchObject({ severity: 'error' })
    expect(anomalies[1]).toMatchObject({ severity: 'warning' })
    expect(anomalies[2]).toMatchObject({ severity: 'error' })

    const prompt = buildDashboardDiagnosePrompt({
      hostname: 'prod-01',
      cpuUsage: 94.2,
      cpuLoad: '4.80',
      ramPercent: 88.5,
      ramDetail: '14.2 GB / 16.0 GB',
      anomalies,
    })
    expect(prompt).toContain('prod-01')
    expect(prompt).toContain('94.2%')
  })

  it('builds prompts for terminal, systemd, and realtime logs and opens ai-agent window', () => {
    expect(
      buildTerminalDiagnosePrompt({ text: 'Permission denied', isSelection: true, cwd: '/srv' }),
    ).toContain('/srv')

    const unit: SystemdUnitSummary = {
      name: 'worker.service',
      loadState: 'loaded',
      activeState: 'failed',
      subState: 'failed',
      unitFileState: 'enabled',
      description: 'Worker',
      isCritical: false,
    }
    expect(
      buildSystemdDiagnosePrompt({
        unit,
        scope: 'system',
        recentErrorLogs: 'Main process exited, code=exited, status=1/FAILURE',
      }),
    ).toContain('worker.service')

    const logItem: RealtimeLogItem = {
      id: 1,
      timestamp: '2026-12-31T08:00:00Z',
      level: 'SEVERE',
      levelValue: 1000,
      logger: 'SshService',
      message: 'Connection reset',
      error: 'SocketException',
      stackTrace: 'at connect()',
    }
    expect(buildRealtimeLogDiagnosePrompt(logItem)).toContain('SocketException')

    const openWindow = vi.fn(() => 'win-ai')
    const updateWindowProps = vi.fn()
    openAiDiagnose({ openWindow, updateWindowProps }, {
      source: 'terminal',
      title: '终端报错排查',
      prompt: 'test prompt',
    })
    expect(openWindow).toHaveBeenCalledWith('ai-agent', expect.objectContaining({
      diagnoseRequest: expect.objectContaining({ source: 'terminal', prompt: 'test prompt' }),
    }))
    expect(updateWindowProps).toHaveBeenCalledWith('win-ai', expect.objectContaining({
      diagnoseRequest: expect.objectContaining({ source: 'terminal' }),
    }))
  })
})
