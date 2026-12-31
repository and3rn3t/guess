import { useEffect, useState } from 'react'

// Defined once, outside the hook, so every render hands out the same function. An effect that
// depends on it would otherwise run again on each render.
const reload = () => window.location.reload()

/**
 * Listens for a `SW_UPDATED` postMessage from the service worker (sent on
 * activate, when it replaces an older one) and returns a flag so the app can prompt the user to reload.
 */
export function useSWUpdate(): { updateAvailable: boolean; reload: () => void } {
  const [updateAvailable, setUpdateAvailable] = useState(false)

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return

    const handler = (event: MessageEvent) => {
      if (event.data?.type === 'SW_UPDATED') {
        setUpdateAvailable(true)
      }
    }
    navigator.serviceWorker.addEventListener('message', handler)
    return () => navigator.serviceWorker.removeEventListener('message', handler)
  }, [])

  return { updateAvailable, reload }
}
