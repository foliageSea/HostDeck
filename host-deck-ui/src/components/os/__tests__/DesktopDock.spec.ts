import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { shallowMount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDesktopStore } from '@/stores/desktop'
import { useSettingsStore } from '@/stores/settings'
import DesktopDock from '../DesktopDock.vue'

vi.mock('@/hooks/useDockMagnification', () => ({
  useDockMagnification: vi.fn(),
}))

describe('DesktopDock', () => {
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

  function mountDock(animate = false) {
    return shallowMount(DesktopDock, {
      global: {
        stubs: {
          TransitionGroup: !animate,
          AppIcon: { template: '<span />' },
          DesktopMenu: true,
          DesktopTooltip: { template: '<div><slot name="trigger" /><slot /></div>' },
        },
      },
    })
  }

  it('shows open child windows in a separate section and restores them', async () => {
    const desktopStore = useDesktopStore()
    const parentId = desktopStore.openWindow('files')!
    const childId = desktopStore.openWindow('editor', { title: '配置文件' }, { parentId })!
    const grandchildId = desktopStore.openWindow(
      'media-viewer',
      { title: '预览图片' },
      { parentId: childId },
    )!
    desktopStore.minimizeWindow(childId)
    const wrapper = mountDock()

    expect(wrapper.find(`[data-dock-window-id="${parentId}"]`).exists()).toBe(false)
    expect(wrapper.findAll('[data-dock-window-id]')).toHaveLength(2)
    expect(wrapper.text()).toContain('配置文件')
    expect(wrapper.text()).toContain('预览图片')

    await wrapper.get(`[data-dock-window-id="${childId}"] button`).trigger('click')

    expect(desktopStore.windows.find((window) => window.id === childId)?.isMinimized).toBe(false)
    expect(desktopStore.activeWindowId).toBe(childId)

    await desktopStore.requestCloseWindow(grandchildId)
    await nextTick()
    expect(wrapper.find(`[data-dock-window-id="${grandchildId}"]`).exists()).toBe(false)
  })

  it('animates pinned apps and the first child window on the same track', async () => {
    const desktopStore = useDesktopStore()
    const wrapper = mountDock(true)
    const track = wrapper.get('.dock-track')
    const parentId = desktopStore.openWindow('files')!

    expect(track.find('.dock-app-enter-active').exists()).toBe(false)
    expect(track.findAll('.dock-separator')).toHaveLength(1)

    desktopStore.pinAppToDock('settings')
    const childId = desktopStore.openWindow('editor', { title: '配置文件' }, { parentId })!
    await nextTick()

    const pinned = track.get('button[aria-label="设置"]').element.closest('[data-dock-slot]')!
    const child = track.get(`[data-dock-window-id="${childId}"]`).element
    const separator = child.previousElementSibling!
    for (const slot of [pinned, separator, child]) {
      expect(slot.parentElement).toBe(track.element)
      expect(slot.getAttribute('class')).toContain('dock-app-enter-active')
    }
    expect(separator.classList.contains('dock-separator')).toBe(true)
    wrapper.unmount()
  })

  it('keeps the dock surface centered without a transform so its blur samples the wallpaper', () => {
    const wrapper = mountDock()
    const dock = wrapper.get('.desktop-dock')

    expect(dock.classes()).toContain('relative')
    expect(dock.classes()).not.toContain('absolute')
    expect(dock.attributes('style') ?? '').not.toContain('transform')
    expect(wrapper.get('.dock-hover-zone').classes()).toContain('justify-center')
  })

  it('switches to a vertical track on the left or right edge', async () => {
    const settingsStore = useSettingsStore()
    const wrapper = mountDock()

    settingsStore.setDockPosition('left')
    await nextTick()

    expect(wrapper.get('.dock-hover-zone').attributes('data-position')).toBe('left')
    expect(wrapper.get('.desktop-dock').attributes('data-position')).toBe('left')
    expect(wrapper.get('.dock-track').classes()).toContain('dock-track-vertical')

    settingsStore.setDockPosition('right')
    await nextTick()

    expect(wrapper.get('.dock-hover-zone').attributes('data-position')).toBe('right')
    expect(wrapper.get('.desktop-dock').attributes('data-position')).toBe('right')
  })
})
