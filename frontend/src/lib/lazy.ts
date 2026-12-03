import { lazy, type ComponentType } from 'react'

const RELOAD_KEY = 'folia:chunk-reload'

/**
 * A tab opened before a new build still asks for the old hashed chunk files, which no longer exist after a
 * redeploy ("Failed to fetch dynamically imported module"). Reload once to pick up the new build; the
 * sessionStorage flag stops a reload loop if the file is genuinely broken, and is cleared after a good load.
 */
export function reloadForNewBuild(): boolean {
  try {
    if (sessionStorage.getItem(RELOAD_KEY)) return false
    sessionStorage.setItem(RELOAD_KEY, '1')
  } catch {
    return false
  }
  window.location.reload()
  return true
}

export function clearReloadFlag() {
  try { sessionStorage.removeItem(RELOAD_KEY) } catch { /* storage blocked */ }
}

/** React.lazy that recovers from a missing chunk by reloading the page once. */
export function lazyWithReload<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  return lazy(() =>
    factory().catch((err: unknown) => {
      if (reloadForNewBuild()) return new Promise<{ default: T }>(() => {}) // the page is reloading; never settle
      throw err
    }),
  )
}
