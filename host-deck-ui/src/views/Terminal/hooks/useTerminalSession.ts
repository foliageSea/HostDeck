import { markRaw, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import { terminalApi } from '@/api/terminal'
import { getUiApi } from '@/lib/ui'
import { useDesktopStore } from '@/stores/desktop'
import { useSettingsStore } from '@/stores/settings'
import { useSshStore } from '@/stores/ssh'
import {
  buildCwdHookCommand,
  buildInitFinishCommand,
  CWD_OSC_ID,
  INIT_DONE_OSC_ID,
  OSC7_ID,
  parseOsc7Path,
} from './terminalCwd'
import { useTerminalCompletion } from './useTerminalCompletion'

interface TerminalProps {
  windowId?: string
  connectionId?: string
  sessionId?: string
  cwd?: string
  startupCommand?: string
  openIframeAfterMs?: number
  openIframeTitle?: string
  openIframeUrl?: string
  shutdownCommand?: string
  closeSessionOnUnmount?: boolean
  closeConnectionOnUnmount?: boolean
}

const CWD_REQUEST_TIMEOUT_MS = 3000
const INIT_TIMEOUT_MS = 3000
const INIT_REVEAL_DELAY_MS = 80

function buildTerminalTheme(isDark: boolean) {
  if (isDark) {
    return {
      background: '#050816',
      black: '#0f172a',
      blue: '#60a5fa',
      brightBlack: '#475569',
      brightBlue: '#93c5fd',
      brightCyan: '#67e8f9',
      brightGreen: '#86efac',
      brightMagenta: '#f0abfc',
      brightRed: '#fca5a5',
      brightWhite: '#f8fafc',
      brightYellow: '#fde68a',
      cursor: '#e2e8f0',
      cyan: '#22d3ee',
      foreground: '#e2e8f0',
      green: '#4ade80',
      magenta: '#e879f9',
      red: '#f87171',
      selectionBackground: '#334155',
      white: '#cbd5e1',
      yellow: '#facc15',
    }
  }

  return {
    background: '#eef1f5',
    black: '#1e293b',
    blue: '#2563eb',
    brightBlack: '#64748b',
    brightBlue: '#1d4ed8',
    brightCyan: '#0e7490',
    brightGreen: '#15803d',
    brightMagenta: '#a21caf',
    brightRed: '#b91c1c',
    brightWhite: '#020617',
    brightYellow: '#a16207',
    cursor: '#0f172a',
    cyan: '#0891b2',
    foreground: '#0f172a',
    green: '#16a34a',
    magenta: '#c026d3',
    red: '#dc2626',
    selectionBackground: '#dbeafe',
    white: '#334155',
    yellow: '#ca8a04',
  }
}

export function useTerminalSession(props: TerminalProps) {
  const sshStore = useSshStore()
  const settingsStore = useSettingsStore()
  const desktopStore = useDesktopStore()
  const terminalContainer = ref<HTMLElement | null>(null)
  const terminalRef = shallowRef<Terminal | null>(null)
  const initializing = ref(true)

  let fitAddon: FitAddon | null = null
  let webLinksAddon: WebLinksAddon | null = null
  let webglAddon: WebglAddon | null = null
  let socket: WebSocket | null = null
  let resizeObserver: ResizeObserver | null = null
  let cwdOscHandler: { dispose: () => void } | null = null
  let osc7Handler: { dispose: () => void } | null = null
  let initDoneHandler: { dispose: () => void } | null = null
  let initTimer: number | null = null
  let trackedCwd: string | null = null
  let terminalBlurHandler: { dispose: () => void } | null = null
  let terminalCursorHandler: { dispose: () => void } | null = null
  let terminalDataHandler: { dispose: () => void } | null = null
  let terminalWriteHandler: { dispose: () => void } | null = null
  let pendingCwdRequest: {
    reject: (reason: Error) => void
    resolve: (path: string) => void
    timeoutId: number
  } | null = null
  let ownedSessionId: string | null = null
  let initializedCwd = false
  let isUnmounted = false
  let isReconnectingTerminal = false
  let startupCommandTimer: number | null = null
  let openIframeTimer: number | null = null

  function sendTerminalInput(data: string) {
    if (socket?.readyState !== WebSocket.OPEN) {
      return false
    }
    socket.send(data)
    completion.handleData(data)
    return true
  }

  const completion = useTerminalCompletion({
    sendInput: sendTerminalInput,
    terminal: terminalRef,
  })

  function delay(ms: number) {
    return new Promise((resolve) => window.setTimeout(resolve, ms))
  }

  function fitTerminal() {
    fitAddon?.fit()
    if (terminalRef.value && socket?.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          cols: terminalRef.value.cols,
          rows: terminalRef.value.rows,
          type: 'resize',
        }),
      )
    }
  }

  function buildTerminalSocketUrl(sessionId: string) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${protocol}//${window.location.host}/api/ws/terminal?sessionId=${sessionId}`
  }

  function clearStartupTimers() {
    if (startupCommandTimer !== null) {
      clearTimeout(startupCommandTimer)
      startupCommandTimer = null
    }

    if (openIframeTimer !== null) {
      clearTimeout(openIframeTimer)
      openIframeTimer = null
    }

    clearInitTimer()
  }

  function clearInitTimer() {
    if (initTimer !== null) {
      clearTimeout(initTimer)
      initTimer = null
    }
  }

  function finishInitializing(delayMs = 0) {
    clearInitTimer()
    if (delayMs <= 0) {
      initializing.value = false
      return
    }

    initTimer = window.setTimeout(() => {
      initTimer = null
      initializing.value = false
    }, delayMs)
  }

  function clearPendingCwdRequest(error?: Error) {
    if (!pendingCwdRequest) {
      return
    }

    clearTimeout(pendingCwdRequest.timeoutId)
    const { reject } = pendingCwdRequest
    pendingCwdRequest = null
    if (error) {
      reject(error)
    }
  }

  function requestCurrentDirectory() {
    if (socket?.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('终端尚未连接。'))
    }
    if (trackedCwd) {
      return Promise.resolve(trackedCwd)
    }
    if (terminalRef.value?.buffer.active.type === 'alternate') {
      return Promise.reject(new Error('终端正在运行全屏程序，请退出后重试。'))
    }
    if (pendingCwdRequest) {
      return Promise.reject(new Error('正在获取当前目录。'))
    }

    return new Promise<string>((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        clearPendingCwdRequest(new Error('获取当前目录超时。'))
      }, CWD_REQUEST_TIMEOUT_MS)
      pendingCwdRequest = { reject, resolve, timeoutId }
      socket?.send(` printf '\\033]${CWD_OSC_ID};%s\\007' "$PWD"\r`)
    })
  }

  async function shutdownTerminalProcess() {
    if (socket?.readyState !== WebSocket.OPEN) {
      return
    }

    socket.send('\x03')
    await delay(300)

    if (props.shutdownCommand) {
      socket.send(`${props.shutdownCommand}\r`)
      await delay(500)
    }
  }

  function shellQuotePosix(value: string) {
    return `'${value.replace(/'/g, `'\\''`)}'`
  }

  async function pasteClipboardToTerminal() {
    if (!navigator.clipboard?.readText) {
      getUiApi().message.error('当前环境不支持读取剪贴板。')
      return
    }

    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        terminalRef.value?.paste(text)
        getUiApi().message.success('已粘贴')
      }
    } catch (error) {
      console.error('Failed to paste terminal clipboard text', error)
      getUiApi().message.error('粘贴失败，请检查剪贴板权限。')
    }
  }

  async function copyTerminalSelection() {
    const terminal = terminalRef.value
    if (!terminal?.hasSelection()) {
      return
    }

    const selection = terminal.getSelection()
    if (!selection) {
      return
    }

    if (!navigator.clipboard?.writeText) {
      getUiApi().message.error('当前环境不支持写入剪贴板。')
      return
    }

    try {
      await navigator.clipboard.writeText(selection)
      getUiApi().message.success('已复制')
      terminal.clearSelection()
    } catch (error) {
      console.error('Failed to copy terminal clipboard text', error)
      getUiApi().message.error('复制失败，请检查剪贴板权限。')
    }
  }

  async function resolveTerminalSession() {
    if (props.sessionId) {
      return props.sessionId
    }

    const connectionId = props.connectionId ?? sshStore.connectionId

    if (!connectionId) {
      throw new Error('当前没有可用的 SSH 连接。')
    }

    const response = await terminalApi.createSession({
      connectionId,
      cols: terminalRef.value?.cols || 80,
      rows: terminalRef.value?.rows || 24,
    })

    ownedSessionId = response.sessionId
    return response.sessionId
  }

  function bindSocket(sessionId: string, options: { isReconnect?: boolean } = {}) {
    const isReconnect = options.isReconnect ?? false
    if (socket) {
      socket.onopen = null
      socket.onmessage = null
      socket.onclose = null
      socket.onerror = null
    }
    terminalDataHandler?.dispose()
    terminalDataHandler = null

    const currentSocket = new WebSocket(buildTerminalSocketUrl(sessionId))
    socket = currentSocket

    currentSocket.onopen = () => {
      if (socket !== currentSocket) {
        return
      }

      fitTerminal()
      terminalRef.value?.focus()

      if (isReconnect) {
        const restoreDir = trackedCwd || props.cwd
        if (restoreDir) {
          currentSocket.send(`cd ${shellQuotePosix(restoreDir)}\r`)
        }
        if (ownedSessionId) {
          currentSocket.send(`${buildCwdHookCommand()}\r`)
        }
        return
      }

      if (!initializedCwd && props.cwd) {
        initializedCwd = true
        currentSocket.send(`cd ${shellQuotePosix(props.cwd)}\r`)
      }

      if (ownedSessionId) {
        currentSocket.send(`${buildCwdHookCommand()}\r`)
        currentSocket.send(`${buildInitFinishCommand()}\r`)
        // 收不到完成信号（非 bash/zsh 等）时兜底，避免遮罩常驻
        finishInitializing(INIT_TIMEOUT_MS)
      } else {
        finishInitializing()
      }

      if (props.startupCommand) {
        startupCommandTimer = window.setTimeout(() => {
          startupCommandTimer = null
          if (socket !== currentSocket || currentSocket.readyState !== WebSocket.OPEN) {
            return
          }
          currentSocket.send(`${props.startupCommand}\r`)

          if (props.openIframeUrl) {
            openIframeTimer = window.setTimeout(() => {
              openIframeTimer = null
              desktopStore.openWindow(
                'iframe-app',
                {
                  title: props.openIframeTitle ?? props.openIframeUrl,
                  url: props.openIframeUrl,
                },
                { parentId: props.windowId },
              )
            }, props.openIframeAfterMs ?? 2000)
          }
        }, 1000)
      }
    }

    currentSocket.onmessage = (event) => {
      if (socket !== currentSocket) {
        return
      }

      const data = typeof event.data === 'string' ? event.data : ''
      completion.handleOutput(data)
      terminalRef.value?.write(data)
    }

    currentSocket.onclose = () => {
      if (socket !== currentSocket) {
        return
      }

      finishInitializing()
      completion.reset()
      clearPendingCwdRequest(new Error('终端连接已关闭。'))
      terminalRef.value?.write('\r\n连接已关闭。\r\n')
    }

    currentSocket.onerror = (error) => {
      if (socket !== currentSocket) {
        return
      }

      finishInitializing()
      completion.close()
      console.error('Terminal socket error', error)
      terminalRef.value?.write('\r\n终端连接失败。\r\n')
    }

    terminalDataHandler =
      terminalRef.value?.onData((data) => {
        sendTerminalInput(data)
      }) ?? null
  }

  function createTerminal() {
    terminalRef.value = markRaw(
      new Terminal({
        allowProposedApi: true,
        cursorBlink: true,
        cursorStyle: 'bar',
        fontFamily: settingsStore.terminalFontFamily,
        fontSize: settingsStore.terminalFontSize,
        theme: buildTerminalTheme(settingsStore.isDark),
      }),
    )

    terminalRef.value.attachCustomKeyEventHandler((event) => {
      if (completion.handleKeyEvent(event)) {
        return false
      }

      if (event.type !== 'keydown' || event.metaKey) {
        return true
      }

      const key = event.key.toLowerCase()
      const isPasteShortcut =
        key === 'v' && event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
      const isCopyShortcut = key === 'c' && event.altKey && !event.ctrlKey && !event.shiftKey

      if (isPasteShortcut || isCopyShortcut) {
        event.preventDefault()
        event.stopPropagation()

        if (isPasteShortcut) {
          void pasteClipboardToTerminal()
        } else {
          void copyTerminalSelection()
        }

        return false
      }

      return true
    })

    fitAddon = markRaw(new FitAddon())
    webLinksAddon = markRaw(
      new WebLinksAddon((event, uri) => {
        event.preventDefault()
        window.open(uri, '_blank', 'noopener')
      }),
    )

    terminalRef.value.loadAddon(fitAddon)
    terminalRef.value.loadAddon(webLinksAddon)
    osc7Handler = terminalRef.value.parser.registerOscHandler(OSC7_ID, (data) => {
      const path = parseOsc7Path(data)
      if (path) {
        trackedCwd = path
      }
      return true
    })
    initDoneHandler = terminalRef.value.parser.registerOscHandler(INIT_DONE_OSC_ID, () => {
      // 留出时间让 clear 之后的提示符渲染完成
      finishInitializing(INIT_REVEAL_DELAY_MS)
      return true
    })
    cwdOscHandler = terminalRef.value.parser.registerOscHandler(CWD_OSC_ID, (path) => {
      if (!pendingCwdRequest) {
        return true
      }

      clearTimeout(pendingCwdRequest.timeoutId)
      const { resolve } = pendingCwdRequest
      pendingCwdRequest = null
      resolve(path)
      return true
    })
    terminalCursorHandler = terminalRef.value.onCursorMove(completion.updateAnchor)
    terminalWriteHandler = terminalRef.value.onWriteParsed(() => {
      if (terminalRef.value?.buffer.active.type === 'alternate') {
        completion.close()
      }
    })
    void completion.refreshSnippets()

    try {
      webglAddon = markRaw(new WebglAddon())
      terminalRef.value.loadAddon(webglAddon)
    } catch (error) {
      webglAddon = null
      console.warn('Terminal WebGL renderer unavailable, falling back to default renderer.', error)
    }
  }

  watch(
    () => settingsStore.isDark,
    (isDark) => {
      if (!terminalRef.value) {
        return
      }

      terminalRef.value.options.theme = buildTerminalTheme(isDark)
    },
  )

  watch(
    () => settingsStore.terminalFontSize,
    (value) => {
      if (!terminalRef.value) {
        return
      }

      terminalRef.value.options.fontSize = value
      fitTerminal()
    },
  )

  watch(
    () => settingsStore.terminalFontFamily,
    (value) => {
      if (!terminalRef.value) {
        return
      }

      terminalRef.value.options.fontFamily = value
      fitTerminal()
    },
  )

  watch(
    () => desktopStore.activeWindowId,
    (activeWindowId) => {
      if (props.windowId && activeWindowId === props.windowId) {
        window.setTimeout(() => {
          fitTerminal()
          terminalRef.value?.focus()
        }, 16)
      }
    },
  )

  watch(
    () => sshStore.reconnectGeneration,
    async () => {
      if (props.sessionId || isUnmounted || isReconnectingTerminal || !terminalRef.value) {
        return
      }

      await nextTick()
      if (isUnmounted || !sshStore.connectionId) {
        return
      }
      if (props.connectionId && props.connectionId !== sshStore.connectionId) {
        return
      }
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
        return
      }

      isReconnectingTerminal = true
      terminalRef.value.write('\r\n\x1b[32m[SSH 已重连，正在恢复终端会话...]\x1b[0m\r\n')
      try {
        const sessionId = await resolveTerminalSession()
        if (isUnmounted) {
          void terminalApi.deleteSession(sessionId).catch(() => undefined)
          return
        }
        bindSocket(sessionId, { isReconnect: true })
      } catch (error) {
        const message = error instanceof Error ? error.message : '恢复终端会话失败。'
        terminalRef.value?.write(`\r\n错误：${message}\r\n`)
      } finally {
        isReconnectingTerminal = false
      }
    },
  )

  onMounted(async () => {
    if (!sshStore.isConnected || !terminalContainer.value) {
      initializing.value = false
      return
    }

    await nextTick()

    createTerminal()
    if (!terminalRef.value || !terminalContainer.value) {
      initializing.value = false
      return
    }

    terminalRef.value.open(terminalContainer.value)
    terminalRef.value.textarea?.addEventListener('blur', completion.close)
    terminalBlurHandler = {
      dispose: () => terminalRef.value?.textarea?.removeEventListener('blur', completion.close),
    }
    fitTerminal()
    terminalRef.value.focus()

    resizeObserver = new ResizeObserver(() => {
      fitTerminal()
    })
    resizeObserver.observe(terminalContainer.value)

    try {
      const sessionId = await resolveTerminalSession()
      bindSocket(sessionId)
    } catch (error) {
      finishInitializing()
      const message = error instanceof Error ? error.message : '创建终端会话失败。'
      terminalRef.value.write(`\r\n错误：${message}\r\n`)
    }
  })

  onBeforeUnmount(async () => {
    isUnmounted = true
    const sessionIdToClose =
      ownedSessionId ?? (props.closeSessionOnUnmount ? (props.sessionId ?? null) : null)

    resizeObserver?.disconnect()
    clearStartupTimers()
    clearPendingCwdRequest(new Error('终端已关闭。'))
    await shutdownTerminalProcess()
    socket?.close()
    cwdOscHandler?.dispose()
    osc7Handler?.dispose()
    initDoneHandler?.dispose()
    terminalBlurHandler?.dispose()
    terminalCursorHandler?.dispose()
    terminalDataHandler?.dispose()
    terminalWriteHandler?.dispose()
    completion.reset()
    terminalRef.value?.dispose()
    webglAddon = null
    webLinksAddon = null
    fitAddon = null
    socket = null
    resizeObserver = null
    cwdOscHandler = null
    osc7Handler = null
    initDoneHandler = null
    terminalBlurHandler = null
    terminalCursorHandler = null
    terminalDataHandler = null
    terminalWriteHandler = null

    if (sessionIdToClose) {
      try {
        await terminalApi.deleteSession(sessionIdToClose)
      } catch (error) {
        console.error('Failed to delete terminal session', error)
      }
    }
  })

  return {
    completion,
    initializing,
    requestCurrentDirectory,
    terminal: terminalRef,
    terminalContainer,
  }
}
