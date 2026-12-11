const IPV4_SEGMENT_PATTERN = /^\d+$/
const HOSTNAME_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
const IPV6_ALLOWED_PATTERN = /^[0-9a-f:]+$/i

function isValidIpv4(value: string): boolean {
  const segments = value.split('.')
  if (segments.length !== 4) {
    return false
  }

  return segments.every((segment) => {
    if (!IPV4_SEGMENT_PATTERN.test(segment)) {
      return false
    }
    const numeric = Number(segment)
    return numeric >= 0 && numeric <= 255
  })
}

function isValidHostname(value: string): boolean {
  if (value.length === 0 || value.length > 253) {
    return false
  }

  const labels = value.split('.')
  if (!labels.every((label) => HOSTNAME_LABEL_PATTERN.test(label))) {
    return false
  }

  const lastLabel = labels[labels.length - 1] ?? ''
  if (IPV4_SEGMENT_PATTERN.test(lastLabel)) {
    return false
  }

  return true
}

function isValidIpv6(value: string): boolean {
  if (!value.includes(':') || !IPV6_ALLOWED_PATTERN.test(value)) {
    return false
  }

  try {
    const parsed = new URL(`http://[${value}]`)
    return Boolean(parsed.hostname)
  } catch {
    return false
  }
}

export function normalizeEgressHost(value: unknown): string {
  if (typeof value !== 'string') {
    return ''
  }

  const trimmed = value.trim()
  if (!trimmed) {
    return ''
  }

  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1).trim()
  }

  return trimmed
}

export function validateEgressHost(value: string): string | null {
  const normalized = normalizeEgressHost(value)
  if (!normalized) {
    return null
  }

  if (
    normalized.includes('://') ||
    normalized.includes('/') ||
    normalized.includes('?') ||
    normalized.includes('#') ||
    normalized.includes('@') ||
    /\s/.test(normalized)
  ) {
    return '请输入有效的 IP 地址或域名，不要包含协议、端口或路径。'
  }

  if (isValidIpv4(normalized) || isValidIpv6(normalized) || isValidHostname(normalized)) {
    return null
  }

  return '请输入有效的 IPv4、IPv6 或域名。'
}

export function formatHostForUrl(host: string): string {
  const normalized = normalizeEgressHost(host)
  if (!normalized) {
    return ''
  }

  return normalized.includes(':') ? `[${normalized}]` : normalized
}

export function resolvePortForwardHttpUrl(
  accessPath: string,
  customEgressIp?: string,
  baseOrigin: string = window.location.origin,
): string {
  const url = new URL(accessPath, baseOrigin)
  const customHost = normalizeEgressHost(customEgressIp)
  if (customHost && validateEgressHost(customHost) === null) {
    url.hostname = formatHostForUrl(customHost)
  }

  return url.href
}

export function resolvePortForwardTcpAddress(
  bindHost: string,
  localPort: number,
  customEgressIp?: string,
  fallbackHostname: string = window.location.hostname,
): string {
  const customHost = normalizeEgressHost(customEgressIp)
  const hasValidCustomHost = Boolean(customHost && validateEgressHost(customHost) === null)
  const effectiveHost =
    bindHost === '0.0.0.0' || bindHost === '::'
      ? hasValidCustomHost
        ? customHost
        : fallbackHostname
      : bindHost

  return `${formatHostForUrl(effectiveHost)}:${localPort}`
}

export function resolveContainerPortUrl(
  defaultHost: string,
  hostPort: string | number | null | undefined,
  customEgressIp?: string,
): string | null {
  const customHost = normalizeEgressHost(customEgressIp)
  const effectiveHost =
    customHost && validateEgressHost(customHost) === null
      ? customHost
      : normalizeEgressHost(defaultHost)
  const portText = hostPort === null || hostPort === undefined ? '' : String(hostPort).trim()

  if (!effectiveHost || !portText) {
    return null
  }

  return `http://${formatHostForUrl(effectiveHost)}:${portText}`
}
