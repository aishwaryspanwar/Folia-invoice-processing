import { prefersReducedMotion } from './utils'

/**
 * First-load intro. Plays once per browser session: the first load in a tab plays it, reloads in the same tab
 * don't, a new tab does again (sessionStorage is per tab). Never on route changes, never with reduced motion.
 * Decided once when this module loads, before anything renders. index.html paints a static copy of the intro's
 * first frame (dark screen and logo tile) before the app loads, using the same rule, so there is no blank gap.
 */
export const INTRO_KEY = 'folia:intro-seen'

function decide(): boolean {
  try {
    if (prefersReducedMotion() || sessionStorage.getItem(INTRO_KEY)) return false
    sessionStorage.setItem(INTRO_KEY, '1') // a reload during the intro should not replay it
    return true
  } catch {
    return false // storage blocked: skip rather than replay on every load
  }
}

export const PLAY_INTRO = decide()

let playing = PLAY_INTRO
const waiting: (() => void)[] = []

/** Run `fn` once the intro hands over to the page (immediately if there is no intro). */
export function whenIntroDone(fn: () => void) {
  if (playing) waiting.push(fn)
  else fn()
}

export function finishIntro() {
  if (!playing) return
  playing = false
  waiting.splice(0).forEach((fn) => fn())
}
