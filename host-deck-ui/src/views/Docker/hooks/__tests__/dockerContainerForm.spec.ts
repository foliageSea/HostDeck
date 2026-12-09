import { describe, expect, it } from 'vitest'
import type { DockerContainerInspect } from '@/api/docker'
import {
  buildCreateContainerPayload,
  buildDockerRunPreview,
  buildImageVolumeDefaults,
  createEmptyEnvRow,
  createEmptyPortRow,
  createEmptyVolumeRow,
  createFormSnapshot,
  createInitialContainerFormState,
  formatEnvRowsToText,
  parseEnvLines,
  parseEnvText,
  parseInspectPorts,
  parseInspectVolumes,
  parsePortSpec,
  serializePortRow,
  serializeVolumeRow,
  splitCommandLine,
  validateContainerForm,
} from '../dockerContainerForm'

describe('dockerContainerForm', () => {
  it('parses and serializes port specs including hostIp, protocol and exposed-only ports', () => {
    const p1 = parsePortSpec('127.0.0.1:8080:80/tcp')
    expect(p1).toMatchObject({ hostIp: '127.0.0.1', hostPort: '8080', containerPort: '80', protocol: 'tcp' })
    expect(serializePortRow(p1!)).toBe('127.0.0.1:8080:80/tcp')

    const p2 = parsePortSpec('0.0.0.0:5353:53/udp')
    expect(p2).toMatchObject({ hostIp: '', hostPort: '5353', containerPort: '53', protocol: 'udp' })
    expect(serializePortRow(p2!)).toBe('5353:53/udp')

    const p3 = parsePortSpec('443/tcp', true)
    expect(p3).toMatchObject({ hostIp: '', hostPort: '', containerPort: '443', protocol: 'tcp', fromImageDefault: true })
    expect(serializePortRow(p3!)).toBe('443/tcp')
  })

  it('parses inspect ports and volumes without losing ro/rw or volume types', () => {
    const inspect: DockerContainerInspect = {
      Config: {
        ExposedPorts: {
          '80/tcp': {},
          '443/tcp': {},
        },
      },
      HostConfig: {
        PortBindings: {
          '80/tcp': [{ HostIp: '0.0.0.0', HostPort: '18080' }],
        },
      },
      Mounts: [
        { Type: 'bind', Source: '/srv/html', Destination: '/usr/share/nginx/html', RW: false },
        { Type: 'volume', Name: 'pg_data', Source: '/var/lib/docker/volumes/pg_data/_data', Destination: '/var/lib/postgresql/data', RW: true },
      ],
    }

    const ports = parseInspectPorts(inspect)
    expect(ports).toHaveLength(2)
    expect(ports[0]).toMatchObject({ hostIp: '', hostPort: '18080', containerPort: '80', protocol: 'tcp' })
    expect(ports[1]).toMatchObject({ hostIp: '', hostPort: '', containerPort: '443', protocol: 'tcp' })

    const volumes = parseInspectVolumes(inspect)
    expect(volumes).toHaveLength(2)
    expect(volumes[0]).toMatchObject({ type: 'bind', source: '/srv/html', destination: '/usr/share/nginx/html', readOnly: true })
    expect(volumes[1]).toMatchObject({ type: 'volume', source: 'pg_data', destination: '/var/lib/postgresql/data', readOnly: false })
    expect(serializeVolumeRow(volumes[0]!)).toBe('/srv/html:/usr/share/nginx/html:ro')
    expect(serializeVolumeRow(volumes[1]!)).toBe('pg_data:/var/lib/postgresql/data')
  })

  it('builds default bind paths for image volumes', () => {
    const rows = buildImageVolumeDefaults('postgres:16', ['/var/lib/postgresql/data', 'my_vol:/data:ro'])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      type: 'bind',
      source: '/opt/docker-volumes/postgres-16/var/lib/postgresql/data',
      destination: '/var/lib/postgresql/data',
      readOnly: false,
      fromImageDefault: true,
    })
    expect(rows[1]).toMatchObject({
      type: 'volume',
      source: 'my_vol',
      destination: '/data',
      readOnly: true,
    })
  })

  it('round-trips env lines and bulk .env text preserving equals signs in values', () => {
    const rows = parseEnvText(`
# comment line

export DATABASE_URL=postgres://user:p=ss@localhost/db?sslmode=disable
APP_ENV=production
EMPTY_VAL=
`)
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      ['DATABASE_URL', 'postgres://user:p=ss@localhost/db?sslmode=disable'],
      ['APP_ENV', 'production'],
      ['EMPTY_VAL', ''],
    ])
    expect(formatEnvRowsToText(rows)).toBe(
      'DATABASE_URL=postgres://user:p=ss@localhost/db?sslmode=disable\nAPP_ENV=production\nEMPTY_VAL=',
    )

    const fromInspect = parseEnvLines(['FOO=bar=baz', 'ONLY_KEY'])
    expect(fromInspect.map((r) => [r.key, r.value])).toEqual([
      ['FOO', 'bar=baz'],
      ['ONLY_KEY', ''],
    ])
  })

  it('splits shell command lines respecting quotes and escapes', () => {
    expect(splitCommandLine('nginx -g "daemon off;"')).toEqual(['nginx', '-g', 'daemon off;'])
    expect(splitCommandLine("sh -c 'echo hello\\ world'")).toEqual(['sh', '-c', 'echo hello\\ world'])
    expect(splitCommandLine('echo a\\ b ""')).toEqual(['echo', 'a b', ''])
  })

  it('validates container name, port conflicts, volume paths and duplicate env keys', () => {
    const state = createInitialContainerFormState(true)
    state.image = ''
    state.name = '-bad-name'
    state.ports = [
      { ...createEmptyPortRow(), hostPort: '8080', containerPort: '80', protocol: 'tcp' },
      { ...createEmptyPortRow(), hostPort: '8080', containerPort: '81', protocol: 'tcp' },
      { ...createEmptyPortRow(), hostIp: '127.0.0.1', hostPort: '', containerPort: '443', protocol: 'tcp' },
    ]
    state.volumes = [
      { ...createEmptyVolumeRow('bind'), source: 'relative/path', destination: '/data' },
      { ...createEmptyVolumeRow('volume'), source: 'bad/vol', destination: 'no-slash' },
    ]
    state.envs = [
      { ...createEmptyEnvRow(), key: 'APP_ENV', value: 'dev' },
      { ...createEmptyEnvRow(), key: 'APP_ENV', value: 'prod' },
    ]

    const result = validateContainerForm(state)
    expect(result.valid).toBe(false)
    expect(result.imageError).toBeTruthy()
    expect(result.nameError).toBeTruthy()
    expect(Object.keys(result.portRowErrors)).toHaveLength(2)
    expect(Object.keys(result.volumeRowErrors)).toHaveLength(2)
    expect(Object.keys(result.envRowErrors)).toHaveLength(1)
  })

  it('builds payload, snapshot and docker run preview accurately', () => {
    const state = createInitialContainerFormState(true)
    state.image = 'nginx:1.27'
    state.name = 'web-proxy'
    state.restartPolicy = 'unless-stopped'
    state.ports = [
      { ...createEmptyPortRow(), hostIp: '127.0.0.1', hostPort: '8080', containerPort: '80', protocol: 'tcp' },
      createEmptyPortRow(),
    ]
    state.volumes = [
      { ...createEmptyVolumeRow('bind'), source: '/etc/nginx/conf.d', destination: '/etc/nginx/conf.d', readOnly: true },
    ]
    state.envs = [
      { ...createEmptyEnvRow(), key: 'TZ', value: 'Asia/Shanghai' },
      { ...createEmptyEnvRow(), key: 'GREETING', value: 'hello world' },
    ]
    state.cmd = ['nginx', '-g', 'daemon off;']

    const payload = buildCreateContainerPayload(state)
    expect(payload).toEqual({
      image: 'nginx:1.27',
      name: 'web-proxy',
      ports: ['127.0.0.1:8080:80/tcp'],
      volumes: ['/etc/nginx/conf.d:/etc/nginx/conf.d:ro'],
      env: ['TZ=Asia/Shanghai', 'GREETING=hello world'],
      restartPolicy: 'unless-stopped',
      cmd: ['nginx', '-g', 'daemon off;'],
      entrypoint: [],
      start: true,
    })

    const preview = buildDockerRunPreview(state)
    expect(preview).toContain('docker run -d \\')
    expect(preview).toContain('--name web-proxy')
    expect(preview).toContain('--restart unless-stopped')
    expect(preview).toContain('-p 127.0.0.1:8080:80/tcp')
    expect(preview).toContain('-v /etc/nginx/conf.d:/etc/nginx/conf.d:ro')
    expect(preview).toContain("-e 'GREETING=hello world'")
    expect(preview).toContain("nginx:1.27 nginx -g 'daemon off;'")

    // Empty rows should not affect snapshot dirty state
    const snapshotBefore = createFormSnapshot(state)
    state.envs.push(createEmptyEnvRow())
    expect(createFormSnapshot(state)).toBe(snapshotBefore)
  })
})
