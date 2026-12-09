import type { DockerContainerInspect, DockerCreateContainerPayload } from '@/api/docker'

export type ContainerPortProtocol = 'tcp' | 'udp'
export type ContainerVolumeType = 'bind' | 'volume'

export interface ContainerPortRow {
  id: string
  hostIp: string
  hostPort: string
  containerPort: string
  protocol: ContainerPortProtocol
  fromImageDefault?: boolean
}

export interface ContainerVolumeRow {
  id: string
  type: ContainerVolumeType
  source: string
  destination: string
  readOnly: boolean
  fromImageDefault?: boolean
}

export interface ContainerEnvRow {
  id: string
  key: string
  value: string
}

export interface ContainerFormState {
  image: string
  name: string
  restartPolicy: string
  start: boolean
  ports: ContainerPortRow[]
  volumes: ContainerVolumeRow[]
  envs: ContainerEnvRow[]
  cmd: string[]
  entrypoint: string[]
}

export interface ContainerFormValidationError {
  section: 'basic' | 'ports' | 'volumes' | 'envs' | 'advanced'
  rowId?: string
  message: string
}

export interface ContainerFormValidationResult {
  valid: boolean
  errors: ContainerFormValidationError[]
  imageError?: string
  nameError?: string
  portRowErrors: Record<string, string>
  volumeRowErrors: Record<string, string>
  envRowErrors: Record<string, string>
}

let rowIdCounter = 0

export function nextFormRowId(prefix: string) {
  rowIdCounter += 1
  return `${prefix}-${rowIdCounter}`
}

export function createEmptyPortRow(): ContainerPortRow {
  return {
    id: nextFormRowId('port'),
    hostIp: '',
    hostPort: '',
    containerPort: '',
    protocol: 'tcp',
  }
}

export function createEmptyVolumeRow(type: ContainerVolumeType = 'bind'): ContainerVolumeRow {
  return {
    id: nextFormRowId('volume'),
    type,
    source: '',
    destination: '',
    readOnly: false,
  }
}

export function createEmptyEnvRow(): ContainerEnvRow {
  return {
    id: nextFormRowId('env'),
    key: '',
    value: '',
  }
}

export function createInitialContainerFormState(start = true): ContainerFormState {
  return {
    image: '',
    name: '',
    restartPolicy: 'no',
    start,
    ports: [],
    volumes: [],
    envs: [],
    cmd: [],
    entrypoint: [],
  }
}

export function isPortRowEmpty(row: ContainerPortRow) {
  return !row.hostIp.trim() && !row.hostPort.trim() && !row.containerPort.trim()
}

export function isVolumeRowEmpty(row: ContainerVolumeRow) {
  return !row.source.trim() && !row.destination.trim()
}

export function isEnvRowEmpty(row: ContainerEnvRow) {
  return !row.key.trim() && !row.value.trim()
}

function sanitizePathSegment(value: string) {
  return (
    value
      .trim()
      .replace(/^[a-z]+:\/\//i, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'container'
  )
}

function normalizeProtocol(raw: string | undefined): ContainerPortProtocol {
  return raw?.trim().toLowerCase() === 'udp' ? 'udp' : 'tcp'
}

export function parsePortSpec(spec: string, fromImageDefault = false): ContainerPortRow | null {
  const trimmed = spec.trim()
  if (!trimmed) {
    return null
  }

  const slashIndex = trimmed.lastIndexOf('/')
  const protocol = slashIndex >= 0 ? normalizeProtocol(trimmed.slice(slashIndex + 1)) : 'tcp'
  const portSpec = (slashIndex >= 0 ? trimmed.slice(0, slashIndex) : trimmed).trim()
  if (!portSpec) {
    return null
  }

  const parts = portSpec.split(':')
  let hostIp = ''
  let hostPort = ''
  let containerPort = ''

  if (parts.length === 1) {
    containerPort = parts[0]?.trim() ?? ''
  } else if (parts.length === 2) {
    hostPort = parts[0]?.trim() ?? ''
    containerPort = parts[1]?.trim() ?? ''
  } else {
    containerPort = parts[parts.length - 1]?.trim() ?? ''
    hostPort = parts[parts.length - 2]?.trim() ?? ''
    hostIp = parts
      .slice(0, parts.length - 2)
      .join(':')
      .trim()
  }

  if (hostIp === '0.0.0.0') {
    hostIp = ''
  }

  if (!containerPort) {
    return null
  }

  return {
    id: nextFormRowId('port'),
    hostIp,
    hostPort,
    containerPort,
    protocol,
    fromImageDefault: fromImageDefault || undefined,
  }
}

export function parseInspectPorts(inspect: DockerContainerInspect): ContainerPortRow[] {
  const rows: ContainerPortRow[] = []
  const configuredPorts = new Set<string>()
  const portBindings = inspect.HostConfig?.PortBindings ?? {}

  for (const [containerPortKey, bindings] of Object.entries(portBindings)) {
    const slashIndex = containerPortKey.lastIndexOf('/')
    const protocol =
      slashIndex >= 0 ? normalizeProtocol(containerPortKey.slice(slashIndex + 1)) : 'tcp'
    const containerPort = (
      slashIndex >= 0 ? containerPortKey.slice(0, slashIndex) : containerPortKey
    ).trim()
    if (!containerPort) continue

    for (const binding of bindings ?? []) {
      if (!binding.HostPort?.trim()) continue
      configuredPorts.add(containerPortKey)
      const rawIp = binding.HostIp?.trim() ?? ''
      rows.push({
        id: nextFormRowId('port'),
        hostIp: rawIp === '0.0.0.0' ? '' : rawIp,
        hostPort: binding.HostPort.trim(),
        containerPort,
        protocol,
      })
    }
  }

  for (const containerPortKey of Object.keys(inspect.Config?.ExposedPorts ?? {})) {
    if (configuredPorts.has(containerPortKey)) continue
    const parsed = parsePortSpec(containerPortKey)
    if (parsed) {
      rows.push(parsed)
    }
  }

  return rows
}

export function parseInspectVolumes(inspect: DockerContainerInspect): ContainerVolumeRow[] {
  return (inspect.Mounts ?? [])
    .filter((mount) => mount.Destination && (mount.Type === 'volume' ? mount.Name : mount.Source))
    .map((mount) => {
      const isVolume = mount.Type === 'volume'
      const source = (isVolume ? mount.Name : mount.Source)?.trim() ?? ''
      return {
        id: nextFormRowId('volume'),
        type: isVolume ? 'volume' : 'bind',
        source,
        destination: mount.Destination?.trim() ?? '',
        readOnly: mount.RW === false,
      }
    })
}

export function buildImageVolumeDefaults(
  imageName: string,
  volumes: string[],
): ContainerVolumeRow[] {
  const imageSegment = sanitizePathSegment(imageName)
  const basePath = `/opt/docker-volumes/${imageSegment}`
  const rows: ContainerVolumeRow[] = []

  for (const rawVolume of volumes) {
    const trimmed = rawVolume.trim()
    if (!trimmed) continue

    if (trimmed.includes(':')) {
      const parts = trimmed.split(':')
      let readOnly = false
      if (parts.length >= 3) {
        const mode = parts[parts.length - 1]?.trim().toLowerCase()
        if (mode === 'ro' || mode === 'rw') {
          readOnly = mode === 'ro'
          parts.pop()
        }
      }
      const source = parts[0]?.trim() ?? ''
      const destination = parts.slice(1).join(':').trim()
      if (!source || !destination) continue
      const isBind = source.startsWith('/') || source.startsWith('.') || source.includes('/')
      rows.push({
        id: nextFormRowId('volume'),
        type: isBind ? 'bind' : 'volume',
        source,
        destination,
        readOnly,
        fromImageDefault: true,
      })
      continue
    }

    const containerPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
    const hostPath = `${basePath}${containerPath}`.replace(/\/+/g, '/')
    rows.push({
      id: nextFormRowId('volume'),
      type: 'bind',
      source: hostPath,
      destination: containerPath,
      readOnly: false,
      fromImageDefault: true,
    })
  }

  return rows
}

export function parseEnvLines(lines: string[]): ContainerEnvRow[] {
  const rows: ContainerEnvRow[] = []
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const eqIndex = rawLine.indexOf('=')
    if (eqIndex < 0) {
      rows.push({
        id: nextFormRowId('env'),
        key: trimmed,
        value: '',
      })
    } else {
      rows.push({
        id: nextFormRowId('env'),
        key: rawLine.slice(0, eqIndex).trim(),
        value: rawLine.slice(eqIndex + 1),
      })
    }
  }
  return rows
}

export function parseEnvText(text: string): ContainerEnvRow[] {
  const rows: ContainerEnvRow[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }
    const normalized = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : rawLine
    const eqIndex = normalized.indexOf('=')
    if (eqIndex < 0) {
      rows.push({
        id: nextFormRowId('env'),
        key: normalized.trim(),
        value: '',
      })
    } else {
      rows.push({
        id: nextFormRowId('env'),
        key: normalized.slice(0, eqIndex).trim(),
        value: normalized.slice(eqIndex + 1),
      })
    }
  }
  return rows
}

export function formatEnvRowsToText(rows: ContainerEnvRow[]): string {
  return rows
    .filter((row) => !isEnvRowEmpty(row))
    .map((row) => `${row.key.trim()}=${row.value}`)
    .join('\n')
}

export function splitCommandLine(input: string): string[] {
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let tokenStarted = false

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? ''

    if (quote === "'") {
      if (ch === "'") {
        quote = null
      } else {
        current += ch
      }
      continue
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null
      } else if (ch === '\\' && i + 1 < input.length) {
        const next = input[i + 1] ?? ''
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          current += next
          i += 1
        } else {
          current += ch
        }
      } else {
        current += ch
      }
      continue
    }

    if (ch === '\\' && i + 1 < input.length) {
      current += input[i + 1] ?? ''
      tokenStarted = true
      i += 1
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      tokenStarted = true
      continue
    }

    if (/\s/.test(ch)) {
      if (tokenStarted) {
        args.push(current)
        current = ''
        tokenStarted = false
      }
      continue
    }

    current += ch
    tokenStarted = true
  }

  if (tokenStarted) {
    args.push(current)
  }

  return args
}

export function serializePortRow(row: ContainerPortRow): string | null {
  if (isPortRowEmpty(row)) {
    return null
  }
  const containerPort = row.containerPort.trim()
  if (!containerPort) {
    return null
  }
  const protocol = normalizeProtocol(row.protocol)
  const hostPort = row.hostPort.trim()
  const hostIp = row.hostIp.trim()

  if (!hostPort) {
    return `${containerPort}/${protocol}`
  }
  if (hostIp && hostIp !== '0.0.0.0') {
    return `${hostIp}:${hostPort}:${containerPort}/${protocol}`
  }
  return `${hostPort}:${containerPort}/${protocol}`
}

export function serializeVolumeRow(row: ContainerVolumeRow): string | null {
  if (isVolumeRowEmpty(row)) {
    return null
  }
  const source = row.source.trim()
  const destination = row.destination.trim()
  if (!source || !destination) {
    return null
  }
  return `${source}:${destination}${row.readOnly ? ':ro' : ''}`
}

export function serializeEnvRow(row: ContainerEnvRow): string | null {
  if (isEnvRowEmpty(row)) {
    return null
  }
  const key = row.key.trim()
  if (!key) {
    return null
  }
  return `${key}=${row.value}`
}

function isValidPortNumber(value: string) {
  if (!/^\d+$/.test(value)) {
    return false
  }
  const num = Number(value)
  return Number.isInteger(num) && num >= 1 && num <= 65535
}

const CONTAINER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/
const ENV_KEY_RE = /^[^=\s]+$/

export function validateContainerForm(state: ContainerFormState): ContainerFormValidationResult {
  const errors: ContainerFormValidationError[] = []
  const portRowErrors: Record<string, string> = {}
  const volumeRowErrors: Record<string, string> = {}
  const envRowErrors: Record<string, string> = {}
  let imageError: string | undefined
  let nameError: string | undefined

  if (!state.image.trim()) {
    imageError = '镜像名称不能为空。'
    errors.push({ section: 'basic', message: imageError })
  }

  const trimmedName = state.name.trim()
  if (trimmedName && !CONTAINER_NAME_RE.test(trimmedName)) {
    nameError = '容器名称需以字母或数字开头，仅允许包含字母、数字、下划线、点号和连字符。'
    errors.push({ section: 'basic', message: nameError })
  }

  const seenHostBindings = new Set<string>()
  for (const row of state.ports) {
    if (isPortRowEmpty(row)) continue

    const hostIp = row.hostIp.trim()
    const hostPort = row.hostPort.trim()
    const containerPort = row.containerPort.trim()
    const protocol = normalizeProtocol(row.protocol)

    if (!containerPort) {
      const msg = '容器端口不能为空。'
      portRowErrors[row.id] = msg
      errors.push({ section: 'ports', rowId: row.id, message: msg })
      continue
    }
    if (!isValidPortNumber(containerPort)) {
      const msg = '容器端口必须为 1–65535 的整数。'
      portRowErrors[row.id] = msg
      errors.push({ section: 'ports', rowId: row.id, message: msg })
      continue
    }
    if (hostPort && !isValidPortNumber(hostPort)) {
      const msg = '宿主机端口必须为 1–65535 的整数。'
      portRowErrors[row.id] = msg
      errors.push({ section: 'ports', rowId: row.id, message: msg })
      continue
    }
    if (hostIp && !hostPort) {
      const msg = '指定监听 IP 时必须同时填写宿主机端口。'
      portRowErrors[row.id] = msg
      errors.push({ section: 'ports', rowId: row.id, message: msg })
      continue
    }
    if (hostIp && /[\s/]/.test(hostIp)) {
      const msg = '监听 IP 格式无效。'
      portRowErrors[row.id] = msg
      errors.push({ section: 'ports', rowId: row.id, message: msg })
      continue
    }
    if (hostPort) {
      const bindingKey = `${hostIp || '0.0.0.0'}:${hostPort}/${protocol}`
      if (seenHostBindings.has(bindingKey)) {
        const msg = `宿主机端口 ${bindingKey} 存在重复映射。`
        portRowErrors[row.id] = msg
        errors.push({ section: 'ports', rowId: row.id, message: msg })
        continue
      }
      seenHostBindings.add(bindingKey)
    }
  }

  const seenDestinations = new Set<string>()
  for (const row of state.volumes) {
    if (isVolumeRowEmpty(row)) continue

    const source = row.source.trim()
    const destination = row.destination.trim()

    if (!source) {
      const msg = row.type === 'volume' ? '请选择或输入命名卷名称。' : '宿主机路径不能为空。'
      volumeRowErrors[row.id] = msg
      errors.push({ section: 'volumes', rowId: row.id, message: msg })
      continue
    }
    if (row.type === 'bind' && !source.startsWith('/')) {
      const msg = '宿主机路径请使用以 / 开头的绝对路径。'
      volumeRowErrors[row.id] = msg
      errors.push({ section: 'volumes', rowId: row.id, message: msg })
      continue
    }
    if (row.type === 'volume' && source.includes('/')) {
      const msg = '命名卷名称不能包含路径分隔符 /。'
      volumeRowErrors[row.id] = msg
      errors.push({ section: 'volumes', rowId: row.id, message: msg })
      continue
    }
    if (!destination) {
      const msg = '容器内路径不能为空。'
      volumeRowErrors[row.id] = msg
      errors.push({ section: 'volumes', rowId: row.id, message: msg })
      continue
    }
    if (!destination.startsWith('/')) {
      const msg = '容器内路径必须以 / 开头。'
      volumeRowErrors[row.id] = msg
      errors.push({ section: 'volumes', rowId: row.id, message: msg })
      continue
    }
    if (seenDestinations.has(destination)) {
      const msg = `容器内路径 ${destination} 存在重复挂载。`
      volumeRowErrors[row.id] = msg
      errors.push({ section: 'volumes', rowId: row.id, message: msg })
      continue
    }
    seenDestinations.add(destination)
  }

  const seenEnvKeys = new Set<string>()
  for (const row of state.envs) {
    if (isEnvRowEmpty(row)) continue
    const key = row.key.trim()
    if (!key) {
      const msg = '环境变量名称不能为空。'
      envRowErrors[row.id] = msg
      errors.push({ section: 'envs', rowId: row.id, message: msg })
      continue
    }
    if (!ENV_KEY_RE.test(key)) {
      const msg = '环境变量名称不能包含空格或等号。'
      envRowErrors[row.id] = msg
      errors.push({ section: 'envs', rowId: row.id, message: msg })
      continue
    }
    if (seenEnvKeys.has(key)) {
      const msg = `环境变量 ${key} 重复定义。`
      envRowErrors[row.id] = msg
      errors.push({ section: 'envs', rowId: row.id, message: msg })
      continue
    }
    seenEnvKeys.add(key)
  }

  return {
    valid: errors.length === 0,
    errors,
    imageError,
    nameError,
    portRowErrors,
    volumeRowErrors,
    envRowErrors,
  }
}

export function buildCreateContainerPayload(
  state: ContainerFormState,
): DockerCreateContainerPayload {
  const ports = state.ports
    .map(serializePortRow)
    .filter((item): item is string => Boolean(item))
  const volumes = state.volumes
    .map(serializeVolumeRow)
    .filter((item): item is string => Boolean(item))
  const env = state.envs
    .map(serializeEnvRow)
    .filter((item): item is string => Boolean(item))
  const cmd = state.cmd.map((item) => item.trim()).filter(Boolean)
  const entrypoint = state.entrypoint.map((item) => item.trim()).filter(Boolean)

  return {
    image: state.image.trim(),
    name: state.name.trim() || undefined,
    ports,
    env,
    volumes,
    restartPolicy: state.restartPolicy || 'no',
    cmd,
    entrypoint,
    start: state.start === true,
  }
}

export function createFormSnapshot(state: ContainerFormState): string {
  return JSON.stringify({
    image: state.image.trim(),
    name: state.name.trim(),
    restartPolicy: state.restartPolicy || 'no',
    start: state.start === true,
    ports: state.ports
      .filter((row) => !isPortRowEmpty(row))
      .map((row) => ({
        hostIp: row.hostIp.trim(),
        hostPort: row.hostPort.trim(),
        containerPort: row.containerPort.trim(),
        protocol: row.protocol,
      })),
    volumes: state.volumes
      .filter((row) => !isVolumeRowEmpty(row))
      .map((row) => ({
        type: row.type,
        source: row.source.trim(),
        destination: row.destination.trim(),
        readOnly: row.readOnly,
      })),
    envs: state.envs
      .filter((row) => !isEnvRowEmpty(row))
      .map((row) => ({
        key: row.key.trim(),
        value: row.value,
      })),
    cmd: state.cmd.map((item) => item.trim()).filter(Boolean),
    entrypoint: state.entrypoint.map((item) => item.trim()).filter(Boolean),
  })
}

function shellQuote(value: string): string {
  if (/^[a-zA-Z0-9_./:@%+=,-]+$/.test(value)) {
    return value
  }
  return `'${value.replace(/'/g, "'\\''")}'`
}

export function buildDockerRunPreview(state: ContainerFormState): string {
  const payload = buildCreateContainerPayload(state)
  const lines: string[] = [payload.start ? 'docker run -d' : 'docker create']

  if (payload.name) {
    lines.push(`  --name ${shellQuote(payload.name)}`)
  }
  if (payload.restartPolicy && payload.restartPolicy !== 'no') {
    lines.push(`  --restart ${shellQuote(payload.restartPolicy)}`)
  }
  for (const port of payload.ports ?? []) {
    if (port.includes(':')) {
      lines.push(`  -p ${shellQuote(port)}`)
    } else {
      lines.push(`  --expose ${shellQuote(port)}`)
    }
  }
  for (const volume of payload.volumes ?? []) {
    lines.push(`  -v ${shellQuote(volume)}`)
  }
  for (const env of payload.env ?? []) {
    lines.push(`  -e ${shellQuote(env)}`)
  }
  if (payload.entrypoint && payload.entrypoint.length > 0) {
    lines.push(`  --entrypoint ${shellQuote(payload.entrypoint[0] ?? '')}`)
    if (payload.entrypoint.length > 1) {
      lines.push(`  # 其余 Entrypoint 参数将通过 API 数组传递: ${JSON.stringify(payload.entrypoint)}`)
    }
  }

  const imageToken = payload.image ? shellQuote(payload.image) : '<IMAGE>'
  const cmdSuffix =
    payload.cmd && payload.cmd.length > 0
      ? ` ${payload.cmd.map(shellQuote).join(' ')}`
      : ''
  lines.push(`  ${imageToken}${cmdSuffix}`)

  const result: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    const isComment = line.trimStart().startsWith('#')
    const hasNextCommandLine = lines
      .slice(i + 1)
      .some((nextLine) => !nextLine.trimStart().startsWith('#'))
    if (isComment || !hasNextCommandLine) {
      result.push(line)
    } else {
      result.push(`${line} \\`)
    }
  }
  return result.join('\n')
}
