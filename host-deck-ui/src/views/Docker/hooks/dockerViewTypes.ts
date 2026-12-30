export interface DockerViewProps {
  windowId?: string
  connectionId?: string
  host?: string
  username?: string
  initialTab?: DockerTabName
  initialContainerKeyword?: string
  focusToken?: number
}

export type DockerTabName =
  | 'overview'
  | 'containers'
  | 'images'
  | 'networks'
  | 'volumes'
  | 'compose'
  | 'settings'

export interface DangerActionConfirmOptions {
  title: string
  content: string
  positiveText: string
  action: () => Promise<void> | void
}
