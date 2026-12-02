/**
 * Dot-matrix shapes for "How Folia works". Each step's shape is a few bold SVG strokes (and the odd filled
 * area) in a 100 x 100 box. It is drawn with thick strokes onto an offscreen canvas at its real size, then
 * sampled onto a fixed 4px grid, so at rest it reads like an LED or halftone matrix: 2px lime dots, no jitter.
 * On a step change the dots scatter across the whole panel, then ease into the new grid in about 0.6 s and
 * snap exactly onto it. One dot pool, one canvas, fillRect per dot; the canvas only redraws while moving.
 *
 * A part can carry an accent: once the shape settles, accent parts 0, 1, 2... light up in Paper one after
 * another (150 ms apart), then the part marked CHECK fades from dim to full lime. It replays whenever the
 * step becomes active again.
 */

type Part = { d: string; fill?: boolean; width?: number; accent?: number }
const CHECK = 9 // accent id of a check mark that fades up after the lit parts

export const DOT_SHAPES: Part[][] = [
  // 01 Ingest: a document with a folded corner and an upward arrow into it
  [{ d: 'M28 16 H58 L72 30 V86 H28 Z' }, { d: 'M58 16 V30 H72' }, { d: 'M50 76 V44' }, { d: 'M39 55 L50 44 L61 55' }],
  // 02 Extract: a document with three bars and a scan band across it
  [
    { d: 'M28 16 H58 L72 30 V86 H28 Z' }, { d: 'M58 16 V30 H72' },
    { d: 'M38 48 H62' }, { d: 'M38 60 H62' }, { d: 'M38 72 H54' },
    { d: 'M18 34 H82 V39 H18 Z', fill: true },
  ],
  // 03 Verify: three checkboxes with ticks and a bar beside each
  [
    { d: 'M16 16 H34 V34 H16 Z' }, { d: 'M20 25 L24 29 L31 20' }, { d: 'M46 25 H84' },
    { d: 'M16 41 H34 V59 H16 Z' }, { d: 'M20 50 L24 54 L31 45' }, { d: 'M46 50 H78' },
    { d: 'M16 66 H34 V84 H16 Z' }, { d: 'M20 75 L24 79 L31 70' }, { d: 'M46 75 H84' },
  ],
  // 04 Match: the invoice and the purchase order side by side (the PO a little lower), their rows at the same
  // heights, a short dash joining each pair of matching rows, and a check underneath
  [
    { d: 'M14 12 H33 L43 22 V62 H14 Z' }, { d: 'M33 12 V22 H43' },
    { d: 'M57 18 H76 L86 28 V68 H57 Z' }, { d: 'M76 18 V28 H86' },
    { d: 'M20 36 H37' }, { d: 'M20 46 H37' }, { d: 'M20 55 H32' },
    { d: 'M63 36 H74' }, { d: 'M63 46 H80' }, { d: 'M63 55 H75' },
    { d: 'M48 36 H52', accent: 0 }, { d: 'M48 46 H52', accent: 1 }, { d: 'M48 55 H52', accent: 2 },
    { d: 'M40 81 L47 88 L61 74', width: 1.25, accent: CHECK },
  ],
  // 05 Guard: a shield with an inner shield
  [
    { d: 'M50 10 L82 23 V48 C82 70 67 82 50 90 C33 82 18 70 18 48 V23 Z' },
    { d: 'M50 27 L68 34 V49 C68 62 60 70 50 75 C40 70 32 62 32 49 V34 Z' },
  ],
  // 06 Decide: a ring with a bold check mark
  [{ d: 'M50 14 A36 36 0 1 1 49.99 14 Z' }, { d: 'M33 51 L45 63 L68 38', width: 1.25 }],
]

const PITCH = 4 // CSS px between dot centres
const DOT = 2 // CSS px dot size
const ALPHA = 0.9
const LIME = '#b2ed97'
const PAPER = '#f5f5f5'
const DIM = 0.3 // a CHECK part's alpha before it fades up
const LIGHT_GAP_S = 0.15 // between lit parts
const LIGHT_FADE_S = 0.12
const CHECK_FADE_S = 0.3
const MORPH_S = 0.52 // per-dot morph length; with the stagger the whole change takes about 0.6 s
const STAGGER_S = 0.08
const SCATTER_PART = 0.4 // first part of each dot's morph goes out to the scatter point

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)
const clamp01 = (t: number) => Math.min(1, Math.max(0, t))

type Raster = { pts: Float32Array; accent: Int8Array }

/**
 * Sample one shape onto the grid. `size` is the shape box in CSS px, `stroke` the stroke width in CSS px.
 * Returns cell origins (top-left, CSS px) relative to the box's top-left, and each cell's accent id (-1 for none).
 */
export function rasterizeShape(step: number, size: number, stroke: number): Raster {
  const c = document.createElement('canvas')
  c.width = c.height = Math.ceil(size)
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return { pts: new Float32Array(), accent: new Int8Array() }
  const k = size / 100
  const paint = (parts: Part[]) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.scale(k, k)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.fillStyle = ctx.strokeStyle = '#000'
    for (const part of parts) {
      const p = new Path2D(part.d)
      if (part.fill) ctx.fill(p)
      else {
        ctx.lineWidth = (stroke * (part.width ?? 1)) / k
        ctx.stroke(p)
      }
    }
    return ctx.getImageData(0, 0, c.width, c.height).data
  }
  const lit = (data: Uint8ClampedArray, x: number, y: number) => data[((y + PITCH / 2) * c.width + x + PITCH / 2) * 4 + 3] > 120
  const parts = DOT_SHAPES[step]
  // each accent group painted on its own, so its cells can be told apart from the rest of the shape
  const ids = [...new Set(parts.flatMap((p) => (p.accent === undefined ? [] : [p.accent])))]
  const groups = ids.map((id) => ({ id, data: paint(parts.filter((p) => p.accent === id)) }))
  const data = paint(parts)
  const out: number[] = []
  const acc: number[] = []
  for (let y = 0; y + PITCH <= c.height; y += PITCH) {
    for (let x = 0; x + PITCH <= c.width; x += PITCH) {
      if (!lit(data, x, y)) continue
      out.push(x, y)
      acc.push(groups.find((g) => lit(g.data, x, y))?.id ?? -1)
    }
  }
  return { pts: new Float32Array(out), accent: new Int8Array(acc) }
}

export class DotMatrix {
  private ctx: CanvasRenderingContext2D
  private w = 0
  private h = 0
  private dpr = 1
  private shapes: Float32Array[] = [] // per step: absolute cell origins on this canvas
  private accents: Int8Array[] = [] // per step: each cell's accent id, -1 for none
  private pool = 0
  private from = new Float32Array()
  private scatter = new Float32Array()
  private to = new Float32Array()
  private pos = new Float32Array()
  private alphaFrom = new Float32Array()
  private alphaTo = new Float32Array()
  private alpha = new Float32Array()
  private delay = new Float32Array()
  private step = -1
  private startedAt = 0
  private fadeFrom = -1 // reduced motion: the step we are fading out of
  private accentAt = -1 // when the settled shape's accent sequence started (ms); -1 when not running
  private accentT = 0 // seconds into the accent sequence the canvas shows; 0 while morphing, Infinity when done
  moving = false

  constructor(
    private canvas: HTMLCanvasElement,
    private opts: {
      reduced: boolean
      sizeOf: (w: number, h: number) => number
      centreX?: (w: number) => number
      centreY?: (h: number) => number
      stroke?: (size: number) => number
      steps?: number[]
    },
  ) {
    this.ctx = canvas.getContext('2d')!
  }

  /** Measure the canvas, rebuild the grid shapes at the new size, and place everything at rest. */
  layout() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.w = this.canvas.clientWidth
    this.h = this.canvas.clientHeight
    this.canvas.width = Math.max(1, Math.round(this.w * this.dpr))
    this.canvas.height = Math.max(1, Math.round(this.h * this.dpr))
    const size = this.opts.sizeOf(this.w, this.h)
    const stroke = this.opts.stroke ? this.opts.stroke(size) : Math.min(16, Math.max(12, size / 34))
    const cx = this.opts.centreX ? this.opts.centreX(this.w) : this.w / 2
    const cy = this.opts.centreY ? this.opts.centreY(this.h) : this.h / 2
    // snap the box's corner to the grid so every dot lands on whole CSS pixels
    const ox = Math.round((cx - size / 2) / PITCH) * PITCH
    const oy = Math.round((cy - size / 2) / PITCH) * PITCH
    const steps = this.opts.steps ?? DOT_SHAPES.map((_, i) => i)
    const rasters = DOT_SHAPES.map((_, i) => {
      if (!steps.includes(i)) return { pts: new Float32Array(), accent: new Int8Array() }
      const r = rasterizeShape(i, size, stroke)
      for (let j = 0; j < r.pts.length; j += 2) { r.pts[j] += ox; r.pts[j + 1] += oy }
      return r
    })
    this.shapes = rasters.map((r) => r.pts)
    this.accents = rasters.map((r) => r.accent)
    this.pool = Math.max(...this.shapes.map((s) => s.length / 2))
    const n = this.pool
    this.from = new Float32Array(n * 2)
    this.scatter = new Float32Array(n * 2)
    this.to = new Float32Array(n * 2)
    this.pos = new Float32Array(n * 2)
    this.alphaFrom = new Float32Array(n)
    this.alphaTo = new Float32Array(n)
    this.alpha = new Float32Array(n)
    this.delay = new Float32Array(n)
    if (this.step >= 0) {
      // a resize lands straight on the finished state
      this.accentAt = -1
      this.accentT = Infinity
      this.placeAtRest(this.step)
    }
  }

  /** Number of lit (non-check) accent parts in the current step's shape. */
  private litParts() {
    let n = 0
    this.accents[this.step]?.forEach((a) => { if (a >= 0 && a !== CHECK) n = Math.max(n, a + 1) })
    return n
  }

  private hasAccents() {
    return this.accents[this.step]?.some((a) => a >= 0) ?? false
  }

  /** Resting alpha of dot i in the current step: a CHECK dot stays dim until the accent sequence brings it up. */
  private restAlpha(i: number) {
    return this.accents[this.step]?.[i] === CHECK ? DIM : ALPHA
  }

  private placeAtRest(step: number) {
    const target = this.shapes[step]
    const count = target.length / 2
    for (let i = 0; i < this.pool; i++) {
      if (i < count) {
        this.pos[i * 2] = this.to[i * 2] = target[i * 2]
        this.pos[i * 2 + 1] = this.to[i * 2 + 1] = target[i * 2 + 1]
        this.alpha[i] = this.alphaTo[i] = this.restAlpha(i)
      } else {
        this.alpha[i] = this.alphaTo[i] = 0
      }
    }
    this.moving = false
    this.draw()
  }

  /** Change to `step`. From nothing, dots gather in from a full-panel scatter; reduced motion fades instead. */
  setStep(step: number, now: number) {
    if (step === this.step || !this.shapes[step]) return
    const prev = this.step
    this.step = step
    this.startedAt = now
    this.accentAt = -1
    this.accentT = 0
    if (this.opts.reduced) {
      this.fadeFrom = prev
      this.moving = true
      return
    }
    const target = this.shapes[step]
    const count = target.length / 2
    for (let i = 0; i < this.pool; i++) {
      // start where the dot is now (mid-morph changes stay smooth), or anywhere on the panel the first time
      const fresh = prev < 0
      this.from[i * 2] = fresh ? Math.random() * this.w : this.pos[i * 2]
      this.from[i * 2 + 1] = fresh ? Math.random() * this.h : this.pos[i * 2 + 1]
      this.scatter[i * 2] = Math.random() * this.w
      this.scatter[i * 2 + 1] = Math.random() * this.h
      this.alphaFrom[i] = fresh ? 0 : this.alpha[i]
      if (i < count) {
        this.to[i * 2] = target[i * 2]
        this.to[i * 2 + 1] = target[i * 2 + 1]
        this.alphaTo[i] = this.restAlpha(i)
      } else {
        // spare dots stay scattered and fade out
        this.to[i * 2] = this.scatter[i * 2]
        this.to[i * 2 + 1] = this.scatter[i * 2 + 1]
        this.alphaTo[i] = 0
      }
      this.delay[i] = Math.random() * STAGGER_S
    }
    this.moving = true
  }

  /** Advance the morph, then the accent sequence. Returns true while it still needs frames. */
  tick(now: number): boolean {
    if (!this.moving) return false
    if (this.accentAt >= 0) {
      this.accentT = (now - this.accentAt) / 1000
      const done = this.accentT >= this.litParts() * LIGHT_GAP_S + CHECK_FADE_S
      if (done) { this.accentAt = -1; this.accentT = Infinity; this.moving = false }
      this.draw()
      return !done
    }
    const t = (now - this.startedAt) / 1000
    if (this.opts.reduced) {
      const k = Math.min(1, t / 0.2)
      this.drawFade(k)
      if (k >= 1) { this.fadeFrom = -1; this.accentT = Infinity; this.placeAtRest(this.step) } // accents shown at once
      return this.moving
    }
    let done = true
    for (let i = 0; i < this.pool; i++) {
      const p = clamp01((t - this.delay[i]) / MORPH_S)
      if (p < 1) done = false
      let x: number
      let y: number
      if (p < SCATTER_PART) {
        const e = easeOutCubic(p / SCATTER_PART)
        x = this.from[i * 2] + (this.scatter[i * 2] - this.from[i * 2]) * e
        y = this.from[i * 2 + 1] + (this.scatter[i * 2 + 1] - this.from[i * 2 + 1]) * e
      } else {
        const e = easeOutCubic((p - SCATTER_PART) / (1 - SCATTER_PART))
        x = this.scatter[i * 2] + (this.to[i * 2] - this.scatter[i * 2]) * e
        y = this.scatter[i * 2 + 1] + (this.to[i * 2 + 1] - this.scatter[i * 2 + 1]) * e
      }
      this.pos[i * 2] = x
      this.pos[i * 2 + 1] = y
      this.alpha[i] = this.alphaFrom[i] + (this.alphaTo[i] - this.alphaFrom[i]) * easeOutCubic(p)
    }
    if (done) {
      this.placeAtRest(this.step) // snap exactly onto the grid
      if (!this.hasAccents()) return false
      this.accentAt = now // settled: start lighting the accent parts
      this.moving = true
      return true
    }
    this.draw()
    return true
  }

  private draw() {
    const { ctx, dpr } = this
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, this.w, this.h)
    ctx.fillStyle = LIME
    // dots at full strength in one pass; only fading (or dim) dots change globalAlpha
    ctx.globalAlpha = ALPHA
    for (let i = 0; i < this.pool; i++) {
      if (this.alpha[i] === ALPHA) ctx.fillRect(Math.round(this.pos[i * 2]) + 1, Math.round(this.pos[i * 2 + 1]) + 1, DOT, DOT)
    }
    for (let i = 0; i < this.pool; i++) {
      const a = this.alpha[i]
      if (a > 0.01 && a !== ALPHA) {
        ctx.globalAlpha = a
        ctx.fillRect(this.pos[i * 2] + 1, this.pos[i * 2 + 1] + 1, DOT, DOT)
      }
    }
    if (this.accentT > 0) this.drawAccents()
    ctx.globalAlpha = 1
  }

  /** Accent layer: lit parts turn Paper one after another, then the check rises from dim to full lime. */
  private drawAccents() {
    const { ctx } = this
    const ids = this.accents[this.step]
    const t = this.accentT
    const checkK = easeOutCubic(clamp01((t - this.litParts() * LIGHT_GAP_S) / CHECK_FADE_S))
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i]
      if (a < 0) continue
      if (a === CHECK) {
        ctx.fillStyle = LIME
        // over the dim dot already drawn: this much more lime brings it to exactly ALPHA
        ctx.globalAlpha = ((ALPHA - DIM) / (1 - DIM)) * checkK
      } else {
        ctx.fillStyle = PAPER
        ctx.globalAlpha = clamp01((t - a * LIGHT_GAP_S) / LIGHT_FADE_S)
      }
      if (ctx.globalAlpha > 0) ctx.fillRect(Math.round(this.pos[i * 2]) + 1, Math.round(this.pos[i * 2 + 1]) + 1, DOT, DOT)
    }
  }

  /** Reduced motion: the old shape fades out while the new one fades in, both on the grid. */
  private drawFade(k: number) {
    const { ctx, dpr } = this
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, this.w, this.h)
    ctx.fillStyle = LIME
    const pass = (pts: Float32Array | undefined, a: number) => {
      if (!pts || a <= 0) return
      ctx.globalAlpha = a
      for (let j = 0; j < pts.length; j += 2) ctx.fillRect(pts[j] + 1, pts[j + 1] + 1, DOT, DOT)
    }
    pass(this.fadeFrom >= 0 ? this.shapes[this.fadeFrom] : undefined, ALPHA * (1 - k))
    pass(this.shapes[this.step], ALPHA * k)
    ctx.globalAlpha = 1
  }
}
