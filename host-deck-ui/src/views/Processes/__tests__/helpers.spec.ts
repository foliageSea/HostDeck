import { describe, expect, it } from 'vitest'
import type { ProcessInfo } from '@/api/process'
import {
  extractProcessName,
  filterProcesses,
  formatRssKb,
  processStateMeta,
  sortProcesses,
} from '../helpers'

const sampleProcesses: ProcessInfo[] = [
  {
    pid: 1,
    user: 'root',
    cpu: 0.2,
    memory: 0.4,
    rss: 12800,
    stat: 'Ss',
    start: 'Dec01',
    time: '1:12',
    command: '/sbin/init splash',
  },
  {
    pid: 1204,
    user: 'www-data',
    cpu: 24.5,
    memory: 6.2,
    rss: 524288,
    stat: 'Rsl+',
    start: '08:01',
    time: '12:40',
    command: '/usr/bin/node /srv/app/server.js --port 8080',
  },
  {
    pid: 2048,
    user: 'postgres',
    cpu: 1.4,
    memory: 14.0,
    rss: 1572864,
    stat: 'Ssl',
    start: '07:50',
    time: '3:05',
    command: '/usr/lib/postgresql/16/bin/postgres -D /var/lib/postgresql/16/main',
  },
  {
    pid: 3001,
    user: 'app',
    cpu: 0,
    memory: 0,
    rss: 0,
    stat: 'Z',
    start: '08:05',
    time: '0:00',
    command: '[defunct]',
  },
]

describe('Processes helpers', () => {
  it('extracts executable names cleanly from full command lines', () => {
    expect(extractProcessName('/usr/bin/node /srv/app/server.js')).toBe('node')
    expect(extractProcessName('sshd: root@pts/0')).toBe('sshd')
    expect(extractProcessName('[kworker/0:1-events]')).toBe('[kworker/0:1-events]')
  })

  it('interprets Linux process STAT codes and formats RSS cleanly', () => {
    expect(processStateMeta('Rsl+')).toMatchObject({
      label: '运行中',
      tone: 'success',
    })
    expect(processStateMeta('Rsl+').detail).toContain('多线程')
    expect(processStateMeta('Z')).toMatchObject({ label: '僵尸进程', tone: 'error' })

    expect(formatRssKb(512)).toBe('512 KB')
    expect(formatRssKb(24576)).toBe('24.0 MB')
    expect(formatRssKb(1572864)).toBe('1.50 GB')
  })

  it('filters by quick scope, user, and keyword', () => {
    expect(
      filterProcesses(sampleProcesses, { keyword: '', quick: 'running', user: '' }).map((p) => p.pid),
    ).toEqual([1204])
    expect(
      filterProcesses(sampleProcesses, { keyword: '', quick: 'highLoad', user: '' }).map((p) => p.pid),
    ).toEqual([1204, 2048])
    expect(
      filterProcesses(sampleProcesses, { keyword: '', quick: 'abnormal', user: '' }).map((p) => p.pid),
    ).toEqual([3001])
    expect(
      filterProcesses(sampleProcesses, { keyword: '', quick: 'all', user: 'postgres' }).map((p) => p.pid),
    ).toEqual([2048])
    expect(
      filterProcesses(sampleProcesses, { keyword: '1204', quick: 'all', user: '' }).map((p) => p.pid),
    ).toEqual([1204])
  })

  it('sorts processes by cpu, rss, pid, and name', () => {
    expect(sortProcesses(sampleProcesses, 'cpu', 'desc').map((p) => p.pid)).toEqual([
      1204, 2048, 1, 3001,
    ])
    expect(sortProcesses(sampleProcesses, 'rss', 'desc').map((p) => p.pid)).toEqual([
      2048, 1204, 1, 3001,
    ])
    expect(sortProcesses(sampleProcesses, 'pid', 'asc').map((p) => p.pid)).toEqual([
      1, 1204, 2048, 3001,
    ])
  })
})
