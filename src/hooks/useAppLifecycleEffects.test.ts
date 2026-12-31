// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { useAppLifecycleEffects, type UseAppLifecycleEffectsOptions } from './useAppLifecycleEffects'
import { useSWUpdate } from './useSWUpdate'

vi.mock('sonner', () => ({ toast: vi.fn() }))

const options: Omit<UseAppLifecycleEffectsOptions, 'updateAvailable' | 'reloadForUpdate'> = {
  gamePhase: 'welcome',
  onboardingDone: true,
  gamesPlayed: 1,
  setShowOnboarding: vi.fn(),
  navigate: vi.fn(),
  setChallenge: vi.fn(),
  serverLastError: null,
  clearServerError: vi.fn(),
  showQuitDialog: false,
  setShowQuitDialog: vi.fn(),
  dispatch: vi.fn(),
  startGame: vi.fn(),
}

describe('useAppLifecycleEffects', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows the update notice once, however often the app renders', () => {
    const serviceWorker = new EventTarget()
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorker, configurable: true })

    // Wired together the way App.tsx does it
    const { rerender } = renderHook(() => {
      const { updateAvailable, reload } = useSWUpdate()
      useAppLifecycleEffects({ ...options, updateAvailable, reloadForUpdate: reload })
    })
    expect(toast).not.toHaveBeenCalled()

    act(() => {
      serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'SW_UPDATED' } }))
    })
    rerender()
    rerender()

    expect(toast).toHaveBeenCalledTimes(1)
  })
})
