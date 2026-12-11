import { describe, expect, it, vi } from 'vitest'
import { resolveInitialDirectoryPath } from '../initialPath'

describe('resolveInitialDirectoryPath', () => {
  it('prefers explicitPath without querying home directory', async () => {
    const fetchHomeDirectory = vi.fn()

    const path = await resolveInitialDirectoryPath({
      connectionId: 'conn-1',
      explicitPath: ' /var/log ',
      fetchHomeDirectory,
    })

    expect(path).toBe('/var/log')
    expect(fetchHomeDirectory).not.toHaveBeenCalled()
  })

  it('loads the remote user home directory when explicitPath is omitted', async () => {
    const fetchHomeDirectory = vi.fn().mockResolvedValue({ path: '/home/alice' })

    const path = await resolveInitialDirectoryPath({
      connectionId: 'conn-1',
      fetchHomeDirectory,
    })

    expect(fetchHomeDirectory).toHaveBeenCalledWith('conn-1')
    expect(path).toBe('/home/alice')
  })

  it('falls back to root when connectionId is missing', async () => {
    const fetchHomeDirectory = vi.fn()

    const path = await resolveInitialDirectoryPath({
      connectionId: null,
      fetchHomeDirectory,
    })

    expect(path).toBe('/')
    expect(fetchHomeDirectory).not.toHaveBeenCalled()
  })

  it('falls back to root when home lookup fails or returns a non-absolute path', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const failedPath = await resolveInitialDirectoryPath({
        connectionId: 'conn-1',
        fetchHomeDirectory: vi.fn().mockRejectedValue(new Error('sftp failed')),
      })
      expect(failedPath).toBe('/')

      const relativePath = await resolveInitialDirectoryPath({
        connectionId: 'conn-1',
        fetchHomeDirectory: vi.fn().mockResolvedValue({ path: 'relative/home' }),
      })
      expect(relativePath).toBe('/')
    } finally {
      warnSpy.mockRestore()
    }
  })
})
