const path = require('node:path')

const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  WebContentsView,
  ipcMain,
  nativeImage,
  screen,
  session,
  shell,
} = require('electron')

const { createServerRuntime } = require('./server-runtime.cjs')
const { createChromeLauncher } = require('./chrome-launcher.cjs')
const { createSettingsStore } = require('./settings-store.cjs')
const { createShellPageLoader } = require('./shell-pages.cjs')
const { createTabManager } = require('./tab-manager.cjs')
const { registerIpcHandlers } = require('./ipc.cjs')
const {
  resolveConfiguredDevUrl,
  waitForUrl,
  configureDevTrust,
} = require('../shared/dev-server.cjs')
const {
  frontendRoot,
  frontendViteConfigPath,
  rendererHtmlRoot,
  repoRoot,
  shellViteConfigPath,
} = require('../shared/project-paths.cjs')

const isPreviewMode = process.env.HOST_DECK_ELECTRON_MODE === 'preview'
const useDevServers = !app.isPackaged && !isPreviewMode
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (process.platform === 'win32') {
  app.setAppUserModelId('com.foliagesea.hostdeck')
}

let applicationUrl = null
let isQuitting = false
let mainWindow = null
let shellPageLoader = null
let tray = null

if (!hasSingleInstanceLock) {
  app.exit(0)
}

const settingsStore = createSettingsStore(app)
const chromeLauncher = createChromeLauncher({ app })
const serverRuntime = createServerRuntime({
  app,
  frontendRoot,
  isPackaged: () => app.isPackaged,
  readSettings: settingsStore.read,
  repoRoot,
  session,
})

const tabManager = createTabManager({
  WebContentsView,
  getApplicationUrl: () => applicationUrl,
  getMainWindow: () => mainWindow,
  onStateChanged: updateTrayMenu,
  preloadPath: path.join(__dirname, '..', 'preload', 'host-deck.cjs'),
  readSettings: settingsStore.read,
  shell,
  writeSettings: settingsStore.write,
})

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

function getDefaultWindowSize() {
  const { width: workAreaWidth, height: workAreaHeight } = screen.getPrimaryDisplay().workAreaSize
  return {
    width: clamp(Math.round(workAreaWidth * 0.75), 1360, 1720),
    height: clamp(Math.round(workAreaHeight * 0.82), 840, 1100),
  }
}

function iconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(frontendRoot, 'public', 'favicon.png')
}

function createTrayIcon() {
  const icon = nativeImage.createFromPath(iconPath())

  return process.platform === 'darwin' ? icon.resize({ width: 16, height: 16 }) : icon
}

function createTrayMenu() {
  const activeTab = tabManager.getActiveTab()

  return Menu.buildFromTemplate([
    { label: '显示主窗口', click: showMainWindow },
    { type: 'separator' },
    { label: '新建 Tab', click: () => tabManager.createTab() },
    {
      label: '刷新当前 Tab',
      enabled: Boolean(activeTab),
      click: () => activeTab?.view.webContents.reloadIgnoringCache(),
    },
    {
      label: '外部浏览器打开',
      enabled: Boolean(activeTab),
      click: async () => {
        const url = activeTab?.view.webContents.getURL()
        if (url) await shell.openExternal(url)
      },
    },
    {
      label: '开发者工具',
      enabled: Boolean(activeTab),
      click: () => activeTab?.view.webContents.openDevTools({ mode: 'detach' }),
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        isQuitting = true
        app.quit()
      },
    },
  ])
}

function updateTrayMenu() {
  if (tray) tray.setContextMenu(createTrayMenu())
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

app.on('second-instance', showMainWindow)

function minimizeToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.hide()
}

function ensureTray() {
  if (tray) return tray

  tray = new Tray(createTrayIcon())
  tray.setToolTip('HostDeck')
  updateTrayMenu()
  tray.on('double-click', showMainWindow)
  tray.on('click', showMainWindow)

  return tray
}

function getWindowFromSender(sender) {
  return BrowserWindow.fromWebContents(sender) ?? mainWindow ?? null
}

function broadcastWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return

  const state = { isMaximized: mainWindow.isMaximized() }
  mainWindow.webContents.send('window:state-changed', state)
  tabManager.broadcastWindowState(state)
}

function isNavigationAborted(error) {
  return (
    error?.code === 'ERR_ABORTED' || error?.code === -3 || /ERR_ABORTED \(-3\)/.test(error?.message)
  )
}

async function loadShellPage(pageName) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  try {
    await shellPageLoader(mainWindow, pageName)
    return true
  } catch (error) {
    if (isNavigationAborted(error)) return false
    throw error
  }
}

async function resolveAppUrl() {
  if (!useDevServers) return await serverRuntime.start()

  return resolveConfiguredDevUrl({
    configFile: frontendViteConfigPath,
    envVarName: 'HOST_DECK_ELECTRON_APP_DEV_URL',
    fallbackPort: 5178,
  })
}

async function restartApplicationServer() {
  if (useDevServers) {
    applicationUrl = await resolveAppUrl()
    tabManager.reloadAll(applicationUrl)
    return applicationUrl
  }

  await serverRuntime.stop()
  applicationUrl = await serverRuntime.start()
  tabManager.reloadAll(applicationUrl)
  return applicationUrl
}

function createWindow() {
  const { width, height } = getDefaultWindowSize()
  const windowFrameOptions =
    process.platform === 'darwin'
      ? {
          titleBarStyle: 'hidden',
          trafficLightPosition: { x: 16, y: 15 },
        }
      : { frame: false }

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 1024,
    minHeight: 720,
    title: 'HostDeck',
    icon: iconPath(),
    ...windowFrameOptions,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'tabs.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  void loadShellPage('loading').catch((error) => {
    console.error('Unable to load loading page:', error)
  })
  mainWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    minimizeToTray()
  })
  mainWindow.on('resize', tabManager.layoutActiveTab)
  mainWindow.on('maximize', () => {
    tabManager.layoutActiveTab()
    broadcastWindowState()
  })
  mainWindow.on('unmaximize', () => {
    tabManager.layoutActiveTab()
    broadcastWindowState()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

async function loadApplication() {
  applicationUrl = await resolveAppUrl()
  if (useDevServers) await waitForUrl(applicationUrl, 15000)
  if (await loadShellPage('tabs')) {
    tabManager.createTab(applicationUrl)
  }
  return applicationUrl
}

registerIpcHandlers({
  chromeLauncher,
  getWindowFromSender,
  ipcMain,
  restartApplicationServer,
  session,
  settingsStore,
  shell,
  tabManager,
})

app
  .whenReady()
  .then(async () => {
    const shellDevServerUrl = useDevServers
      ? await resolveConfiguredDevUrl({
          configFile: shellViteConfigPath,
          envVarName: 'HOST_DECK_ELECTRON_SHELL_DEV_URL',
          fallbackPort: 5180,
        })
      : null

    if (useDevServers) {
      const appUrl = await resolveAppUrl()
      configureDevTrust(session.defaultSession, [shellDevServerUrl, appUrl])
      await waitForUrl(shellDevServerUrl, 30000)
    }

    shellPageLoader = createShellPageLoader({
      rendererHtmlRoot,
      shellDevServerUrl,
      useShellDevServer: useDevServers,
    })

    ensureTray()
    createWindow()
    const url = await loadApplication()

    app.on('activate', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        showMainWindow()
        return
      }
      createWindow()
      applicationUrl = url
      void loadShellPage('tabs')
        .then((didLoad) => {
          if (didLoad) tabManager.createTab(url)
        })
        .catch((error) => {
          console.error('Unable to load tabs page:', error)
        })
    })
  })
  .catch((error) => {
    console.error('Unable to start HostDeck:', error)
    app.quit()
  })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) app.quit()
})

app.on('before-quit', () => {
  isQuitting = true
  serverRuntime.stop()
})
