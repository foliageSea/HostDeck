import { describe, expect, it } from 'vitest'
import {
  formatHostForUrl,
  normalizeEgressHost,
  resolveContainerPortUrl,
  resolvePortForwardHttpUrl,
  resolvePortForwardTcpAddress,
  validateEgressHost,
} from '../egress-host'

describe('egress-host helpers', () => {
  it('normalizes and validates IPv4, IPv6, hostname, and empty values', () => {
    expect(normalizeEgressHost('  203.0.113.10  ')).toBe('203.0.113.10')
    expect(normalizeEgressHost('[2001:db8::1]')).toBe('2001:db8::1')
    expect(normalizeEgressHost('  ')).toBe('')

    expect(validateEgressHost('')).toBeNull()
    expect(validateEgressHost('203.0.113.10')).toBeNull()
    expect(validateEgressHost('2001:db8::1')).toBeNull()
    expect(validateEgressHost('[2001:db8::1]')).toBeNull()
    expect(validateEgressHost('app.example.com')).toBeNull()

    expect(validateEgressHost('http://203.0.113.10')).not.toBeNull()
    expect(validateEgressHost('203.0.113.10:8080')).not.toBeNull()
    expect(validateEgressHost('203.0.113.10/path')).not.toBeNull()
    expect(validateEgressHost('999.0.0.1')).not.toBeNull()
  })

  it('formats IPv6 hosts with brackets for URLs', () => {
    expect(formatHostForUrl('203.0.113.10')).toBe('203.0.113.10')
    expect(formatHostForUrl('2001:db8::1')).toBe('[2001:db8::1]')
  })

  it('replaces hostname for HTTP port forward URLs while keeping scheme and port', () => {
    expect(
      resolvePortForwardHttpUrl('/port-forward/12/', '', 'http://127.0.0.1:8080'),
    ).toBe('http://127.0.0.1:8080/port-forward/12/')
    expect(
      resolvePortForwardHttpUrl('/port-forward/12/', '203.0.113.10', 'http://127.0.0.1:8080'),
    ).toBe('http://203.0.113.10:8080/port-forward/12/')
    expect(
      resolvePortForwardHttpUrl('/port-forward/12/', '2001:db8::1', 'https://localhost:8443'),
    ).toBe('https://[2001:db8::1]:8443/port-forward/12/')
  })

  it('uses custom egress IP for wildcard TCP port forward bind hosts', () => {
    expect(resolvePortForwardTcpAddress('0.0.0.0', 8081, '203.0.113.10', 'localhost')).toBe(
      '203.0.113.10:8081',
    )
    expect(resolvePortForwardTcpAddress('::', 8081, '2001:db8::1', 'localhost')).toBe(
      '[2001:db8::1]:8081',
    )
    expect(resolvePortForwardTcpAddress('127.0.0.1', 8081, '203.0.113.10', 'localhost')).toBe(
      '127.0.0.1:8081',
    )
  })

  it('uses custom egress IP for Docker container port URLs', () => {
    expect(resolveContainerPortUrl('10.0.0.5', '8080', '')).toBe('http://10.0.0.5:8080')
    expect(resolveContainerPortUrl('10.0.0.5', '8080', '203.0.113.10')).toBe(
      'http://203.0.113.10:8080',
    )
    expect(resolveContainerPortUrl('10.0.0.5', '8080', '2001:db8::1')).toBe(
      'http://[2001:db8::1]:8080',
    )
    expect(resolveContainerPortUrl('10.0.0.5', null, '203.0.113.10')).toBeNull()
  })
})
