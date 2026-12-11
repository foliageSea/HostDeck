import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '@/stores/settings'

function setPlatform(platform: string, userAgent = '') {
  Object.defineProperty(navigator, 'platform', {
    configurable: true,
    value: platform,
  })
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: userAgent,
  })
}

describe('settings window controls style', () => {
  beforeEach(() => {
    window.localStorage.clear()
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockReturnValue({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
      }),
    })
    setActivePinia(createPinia())
  })

  it('uses macOS controls by default on Apple platforms', () => {
    setPlatform('MacIntel')

    expect(useSettingsStore().windowControlsStyle).toBe('mac')
  })

  it('uses Windows controls by default on non-Apple platforms', () => {
    setPlatform('Linux x86_64')

    expect(useSettingsStore().windowControlsStyle).toBe('win')
  })

  it('keeps an explicitly saved controls style', () => {
    setPlatform('Linux x86_64')
    window.localStorage.setItem('host-deck-ui.windowControlsStyle', 'mac')

    expect(useSettingsStore().windowControlsStyle).toBe('mac')
  })

  it('disables window blur by default and persists an enabled value', async () => {
    const settingsStore = useSettingsStore()

    expect(settingsStore.windowBlur).toBe(false)

    settingsStore.setWindowBlur(true)
    await nextTick()

    expect(window.localStorage.getItem('host-deck-ui.windowBlur')).toBe('true')
  })

  it('enables the dark window border by default and persists changes', async () => {
    const settingsStore = useSettingsStore()

    expect(settingsStore.darkWindowBorder).toBe(true)

    settingsStore.setDarkWindowBorder(false)
    await nextTick()

    expect(window.localStorage.getItem('host-deck-ui.darkWindowBorder')).toBe('false')
  })

  it('uses the bottom Dock by default and persists another position', async () => {
    const settingsStore = useSettingsStore()

    expect(settingsStore.dockPosition).toBe('left')

    settingsStore.setDockPosition('right')
    await nextTick()

    expect(window.localStorage.getItem('host-deck-ui.dockPosition')).toBe('right')
  })

  it('falls back to the bottom Dock for an invalid saved position', () => {
    window.localStorage.setItem('host-deck-ui.dockPosition', 'top')

    expect(useSettingsStore().dockPosition).toBe('left')
  })

  it('persists a custom window switch shortcut', async () => {
    const settingsStore = useSettingsStore()

    settingsStore.setWindowSwitchShortcut({
      altKey: false,
      code: 'KeyK',
      ctrlKey: true,
      ctrlOrMeta: false,
      key: 'k',
      metaKey: false,
      shiftKey: true,
    })
    await nextTick()

    expect(
      JSON.parse(window.localStorage.getItem('host-deck-ui.windowSwitchShortcut') ?? ''),
    ).toEqual(settingsStore.windowSwitchShortcut)
  })

  it('persists a custom window switcher toggle shortcut independently', async () => {
    const settingsStore = useSettingsStore()

    settingsStore.setWindowSwitcherToggleShortcut({
      altKey: false,
      code: 'KeyJ',
      ctrlKey: true,
      ctrlOrMeta: false,
      key: 'j',
      metaKey: false,
      shiftKey: false,
    })
    await nextTick()

    expect(
      JSON.parse(window.localStorage.getItem('host-deck-ui.windowSwitcherToggleShortcut') ?? ''),
    ).toEqual(settingsStore.windowSwitcherToggleShortcut)
    expect(settingsStore.windowSwitchShortcut.code).toBe('Backquote')
  })

  it('persists and clears custom egress IP in localStorage', async () => {
    const settingsStore = useSettingsStore()

    expect(settingsStore.customEgressIp).toBe('')

    settingsStore.setCustomEgressIp(' 203.0.113.10 ')
    await nextTick()

    expect(settingsStore.customEgressIp).toBe('203.0.113.10')
    expect(window.localStorage.getItem('host-deck-ui.customEgressIp')).toBe('203.0.113.10')

    settingsStore.setCustomEgressIp('')
    await nextTick()

    expect(settingsStore.customEgressIp).toBe('')
    expect(window.localStorage.getItem('host-deck-ui.customEgressIp')).toBeNull()
  })
})
