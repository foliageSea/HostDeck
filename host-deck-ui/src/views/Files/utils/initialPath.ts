export async function resolveInitialDirectoryPath(options: {
  connectionId?: string | null
  explicitPath?: string
  fetchHomeDirectory: (connectionId: string) => Promise<{ path: string }>
}): Promise<string> {
  const explicitPath = options.explicitPath?.trim()
  if (explicitPath) {
    return explicitPath
  }

  if (!options.connectionId) {
    return '/'
  }

  try {
    const { path } = await options.fetchHomeDirectory(options.connectionId)
    const normalized = path.trim()
    return normalized.startsWith('/') ? normalized : '/'
  } catch (error) {
    console.warn('Failed to resolve remote home directory, falling back to /', error)
    return '/'
  }
}
