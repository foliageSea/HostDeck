import { isMap, parseDocument } from 'yaml'
import type {
  DockerComposeCreatePayload,
  DockerCreateNetworkPayload,
  DockerCreateVolumePayload,
} from '@/api/docker'

export interface KeyValueRow {
  id: string
  key: string
  value: string
}

export interface ComposeTemplateOption {
  key: string
  label: string
  content: string
}

export interface ComposeFormValidationResult {
  valid: boolean
  projectNameError?: string
  workingDirError?: string
  fileNameError?: string
  contentError?: string
}

export interface NetworkFormState {
  name: string
  driver: string
  internal: boolean
  attachable: boolean
  ingress: boolean
  options: KeyValueRow[]
  labels: KeyValueRow[]
}

export interface NetworkFormValidationResult {
  valid: boolean
  nameError?: string
  driverError?: string
  optionRowErrors: Record<string, string>
  labelRowErrors: Record<string, string>
}

export interface VolumeFormState {
  name: string
  driver: string
  options: KeyValueRow[]
  labels: KeyValueRow[]
}

export interface VolumeFormValidationResult {
  valid: boolean
  nameError?: string
  driverError?: string
  optionRowErrors: Record<string, string>
  labelRowErrors: Record<string, string>
}

export const COMPOSE_FILE_NAMES = [
  'docker-compose.yml',
  'compose.yml',
  'docker-compose.yaml',
  'compose.yaml',
] as const

export const COMPOSE_FILE_NAME_OPTIONS = COMPOSE_FILE_NAMES.map((name) => ({
  label: name,
  value: name,
}))

export const DEFAULT_COMPOSE_CONTENT = `services:
  app:
    image: nginx:latest
    ports:
      - "18080:80"
    restart: unless-stopped
`

export const COMPOSE_TEMPLATES: ComposeTemplateOption[] = [
  {
    key: 'nginx',
    label: 'Nginx',
    content: DEFAULT_COMPOSE_CONTENT,
  },
  {
    key: 'postgres',
    label: 'PostgreSQL',
    content: `services:
  postgres:
    image: postgres:16
    restart: unless-stopped
    ports:
      - "127.0.0.1:5432:5432"
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?请输入 POSTGRES_PASSWORD}
      POSTGRES_DB: app
    volumes:
      - pg_data:/var/lib/postgresql/data

volumes:
  pg_data:
`,
  },
  {
    key: 'redis',
    label: 'Redis',
    content: `services:
  redis:
    image: redis:7-alpine
    restart: unless-stopped
    command: ["redis-server", "--appendonly", "yes"]
    ports:
      - "127.0.0.1:6379:6379"
    volumes:
      - redis_data:/data

volumes:
  redis_data:
`,
  },
  {
    key: 'blank',
    label: '空白模板',
    content: `services:
  app:
    image: ""
`,
  },
]

export const NETWORK_DRIVER_OPTIONS = [
  { label: 'bridge', value: 'bridge' },
  { label: 'overlay', value: 'overlay' },
  { label: 'macvlan', value: 'macvlan' },
  { label: 'ipvlan', value: 'ipvlan' },
  { label: 'host', value: 'host' },
  { label: 'none', value: 'none' },
]

export const VOLUME_DRIVER_OPTIONS = [{ label: 'local', value: 'local' }]

const DOCKER_RESOURCE_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/
const COMPOSE_PROJECT_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*$/
const COMPOSE_FILE_NAME_PATTERN = /^[^\/\\\u0000-\u001f]+\.ya?ml$/i

let kvRowCounter = 0

export function nextKeyValueRowId(prefix = 'kv') {
  kvRowCounter += 1
  return `${prefix}-${kvRowCounter}`
}

export function createEmptyKeyValueRow(prefix = 'kv'): KeyValueRow {
  return {
    id: nextKeyValueRowId(prefix),
    key: '',
    value: '',
  }
}

export function isKeyValueRowEmpty(row: KeyValueRow) {
  return !row.key.trim() && !row.value.trim()
}

export function validateKeyValueRows(rows: KeyValueRow[]): Record<string, string> {
  const errors: Record<string, string> = {}
  const seenKeys = new Map<string, string>()

  for (const row of rows) {
    if (isKeyValueRowEmpty(row)) {
      continue
    }

    const key = row.key.trim()
    const value = row.value.trim()

    if (!key) {
      errors[row.id] = '键名不能为空'
      continue
    }

    if (key.includes('=')) {
      errors[row.id] = '键名不能包含等号'
      continue
    }

    if (!value) {
      errors[row.id] = '键值不能为空'
      continue
    }

    if (seenKeys.has(key)) {
      errors[row.id] = `键名 "${key}" 重复`
      continue
    }

    seenKeys.set(key, row.id)
  }

  return errors
}

export function serializeKeyValueRows(rows: KeyValueRow[]): Record<string, string> {
  const entries: [string, string][] = []
  for (const row of rows) {
    const key = row.key.trim()
    const value = row.value.trim()
    if (!key || !value) {
      continue
    }
    entries.push([key, value])
  }
  return Object.fromEntries(entries)
}

export function deriveComposeProjectName(dirPath: string): string {
  const normalized = dirPath.trim().replace(/[\\/]+$/, '')
  if (!normalized) {
    return ''
  }
  const lastSep = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  const base = (lastSep >= 0 ? normalized.slice(lastSep + 1) : normalized).toLowerCase()
  const cleaned = base
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '')
  return cleaned
}

export function isValidComposeFileName(fileName: string): boolean {
  const trimmed = fileName.trim()
  return COMPOSE_FILE_NAME_PATTERN.test(trimmed)
}

export function validateComposeYaml(content: string): string | undefined {
  if (!content.trim()) {
    return 'Compose YAML 内容不能为空'
  }

  try {
    const doc = parseDocument(content)
    if (doc.errors.length > 0) {
      const firstError = doc.errors[0]
      const linePos = firstError?.linePos?.[0]
      if (linePos) {
        return `YAML 语法错误（第 ${linePos.line} 行，第 ${linePos.col} 列）：${firstError.message.split('\n')[0]}`
      }
      return `YAML 语法错误：${firstError?.message.split('\n')[0] ?? '格式不正确'}`
    }

    if (!isMap(doc.contents)) {
      return 'Compose 配置根节点必须为 YAML 对象'
    }
  } catch (error) {
    return error instanceof Error ? `YAML 解析失败：${error.message}` : 'YAML 语法错误'
  }

  return undefined
}

export function countEnvEntries(envText: string): number {
  let count = 0
  for (const rawLine of envText.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }
    count += 1
  }
  return count
}

export function validateComposeFields(form: DockerComposeCreatePayload) {
  let projectNameError: string | undefined
  let workingDirError: string | undefined
  let fileNameError: string | undefined

  const projectName = form.projectName.trim()
  if (!projectName) {
    projectNameError = '请输入项目名'
  } else if (!COMPOSE_PROJECT_NAME_PATTERN.test(projectName)) {
    projectNameError = '项目名仅支持小写字母、数字、下划线和连字符，且须以字母或数字开头'
  }

  const workingDir = form.workingDir.trim()
  if (!workingDir) {
    workingDirError = '请输入配置文件目录'
  } else if (!workingDir.startsWith('/')) {
    workingDirError = '请输入绝对路径'
  }

  const fileName = form.fileName.trim()
  if (!fileName) {
    fileNameError = '请输入文件名'
  } else if (!isValidComposeFileName(fileName)) {
    fileNameError = '文件名须以 .yml 或 .yaml 结尾，且不能包含路径分隔符'
  }

  return { projectNameError, workingDirError, fileNameError }
}

export function validateComposeForm(form: DockerComposeCreatePayload): ComposeFormValidationResult {
  const fields = validateComposeFields(form)
  const contentError = validateComposeYaml(form.content)
  return { ...fields, contentError, valid: !Object.values(fields).some(Boolean) && !contentError }
}

export function createComposeFormSnapshot(form: DockerComposeCreatePayload): string {
  return JSON.stringify({
    projectName: form.projectName.trim(),
    workingDir: form.workingDir.trim(),
    fileName: form.fileName.trim(),
    content: form.content,
    envContent: form.envContent ?? '',
    writeEnvFile: form.writeEnvFile === true,
    startAfterCreate: form.startAfterCreate === true,
  })
}

export function isNetworkSwitchDisabled(driver: string): boolean {
  const normalized = driver.trim().toLowerCase()
  return normalized === 'host' || normalized === 'none'
}

export function createInitialNetworkFormState(): NetworkFormState {
  return {
    name: '',
    driver: 'bridge',
    internal: false,
    attachable: false,
    ingress: false,
    options: [],
    labels: [],
  }
}

export function validateNetworkForm(
  state: NetworkFormState,
  existingNames: string[] = [],
): NetworkFormValidationResult {
  let nameError: string | undefined
  let driverError: string | undefined

  const name = state.name.trim()
  if (!name) {
    nameError = '请输入网络名称'
  } else if (!DOCKER_RESOURCE_NAME_PATTERN.test(name)) {
    nameError = '名称须以字母或数字开头，仅支持字母、数字、点、下划线和连字符'
  } else if (existingNames.includes(name)) {
    nameError = `网络 "${name}" 已存在`
  }

  const driver = state.driver.trim()
  if (!driver) {
    driverError = '请选择驱动'
  }

  const optionRowErrors = validateKeyValueRows(state.options)
  const labelRowErrors = validateKeyValueRows(state.labels)

  const valid =
    !nameError &&
    !driverError &&
    Object.keys(optionRowErrors).length === 0 &&
    Object.keys(labelRowErrors).length === 0

  return {
    valid,
    nameError,
    driverError,
    optionRowErrors,
    labelRowErrors,
  }
}

export function buildCreateNetworkPayload(state: NetworkFormState): DockerCreateNetworkPayload {
  const driver = state.driver.trim() || 'bridge'
  const switchesDisabled = isNetworkSwitchDisabled(driver)
  return {
    name: state.name.trim(),
    driver,
    internal: switchesDisabled ? false : state.internal,
    attachable: switchesDisabled ? false : state.attachable,
    ingress: driver === 'overlay' && state.ingress,
    options: serializeKeyValueRows(state.options),
    labels: serializeKeyValueRows(state.labels),
  }
}

export function createInitialVolumeFormState(): VolumeFormState {
  return {
    name: '',
    driver: 'local',
    options: [],
    labels: [],
  }
}

export function validateVolumeForm(
  state: VolumeFormState,
  existingNames: string[] = [],
): VolumeFormValidationResult {
  let nameError: string | undefined
  let driverError: string | undefined

  const name = state.name.trim()
  if (!name) {
    nameError = '请输入存储卷名称'
  } else if (!DOCKER_RESOURCE_NAME_PATTERN.test(name)) {
    nameError = '名称须以字母或数字开头，仅支持字母、数字、点、下划线和连字符'
  } else if (existingNames.includes(name)) {
    nameError = `存储卷 "${name}" 已存在`
  }

  const driver = state.driver.trim()
  if (!driver) {
    driverError = '请选择驱动'
  }

  const optionRowErrors = validateKeyValueRows(state.options)
  const labelRowErrors = validateKeyValueRows(state.labels)

  const valid =
    !nameError &&
    !driverError &&
    Object.keys(optionRowErrors).length === 0 &&
    Object.keys(labelRowErrors).length === 0

  return {
    valid,
    nameError,
    driverError,
    optionRowErrors,
    labelRowErrors,
  }
}

export function buildCreateVolumePayload(state: VolumeFormState): DockerCreateVolumePayload {
  return {
    name: state.name.trim(),
    driver: state.driver.trim() || 'local',
    options: serializeKeyValueRows(state.options),
    labels: serializeKeyValueRows(state.labels),
  }
}

function shellQuote(value: string): string {
  if (/^[a-zA-Z0-9_./:@%+=,-]+$/.test(value)) {
    return value
  }
  return `'${value.replace(/'/g, "'\\''")}'`
}

function joinMultilineCommand(lines: string[]): string {
  return lines.map((line, index) => (index < lines.length - 1 ? `${line} \\` : line)).join('\n')
}

export function buildDockerComposePreview(form: DockerComposeCreatePayload): string {
  const workingDir = form.workingDir.trim() || '<WORKING_DIR>'
  const fileName = form.fileName.trim() || 'docker-compose.yml'
  const dirPrefix = workingDir.endsWith('/') ? workingDir : `${workingDir}/`
  const composePath = `${dirPrefix}${fileName}`
  const projectName = form.projectName.trim() || '<PROJECT_NAME>'
  const displayPath = (path: string) => path.replace(/[\r\n]/g, ' ')
  return [
    `# 配置文件：${displayPath(composePath)}`,
    ...(form.writeEnvFile ? [`# 环境变量：${displayPath(`${dirPrefix}.env`)}`] : []),
    joinMultilineCommand([
      'docker compose',
      `  --project-directory ${shellQuote(workingDir)}`,
      `  -p ${shellQuote(projectName)}`,
      `  -f ${shellQuote(composePath)}`,
      form.startAfterCreate ? '  up -d' : '  config --quiet',
    ]),
  ].join('\n')
}

export function buildDockerNetworkCreatePreview(state: NetworkFormState): string {
  const payload = buildCreateNetworkPayload(state)
  const lines: string[] = ['docker network create']

  if (payload.driver) {
    lines.push(`  --driver ${shellQuote(payload.driver)}`)
  }
  if (payload.internal) {
    lines.push('  --internal')
  }
  if (payload.attachable) {
    lines.push('  --attachable')
  }
  if (payload.ingress) {
    lines.push('  --ingress')
  }
  for (const [key, value] of Object.entries(payload.options ?? {})) {
    lines.push(`  --opt ${shellQuote(`${key}=${value}`)}`)
  }
  for (const [key, value] of Object.entries(payload.labels ?? {})) {
    lines.push(`  --label ${shellQuote(`${key}=${value}`)}`)
  }
  lines.push(`  ${shellQuote(payload.name || '<NETWORK_NAME>')}`)

  return joinMultilineCommand(lines)
}

export function buildDockerVolumeCreatePreview(state: VolumeFormState): string {
  const payload = buildCreateVolumePayload(state)
  const lines: string[] = ['docker volume create']

  if (payload.driver) {
    lines.push(`  --driver ${shellQuote(payload.driver)}`)
  }
  for (const [key, value] of Object.entries(payload.options ?? {})) {
    lines.push(`  --opt ${shellQuote(`${key}=${value}`)}`)
  }
  for (const [key, value] of Object.entries(payload.labels ?? {})) {
    lines.push(`  --label ${shellQuote(`${key}=${value}`)}`)
  }
  lines.push(`  ${shellQuote(payload.name || '<VOLUME_NAME>')}`)

  return joinMultilineCommand(lines)
}
