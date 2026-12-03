/**
 * Flowing "out-of-focus foliage" for the landing hero, drawn with a tiny raw-WebGL program (no three.js, so the
 * landing page stays light). Three octaves of simplex noise drift at different speeds and are mapped onto the
 * forest, moss and pine palette with light pine highlights; the area near the cursor warps and blooms lime.
 *
 * Pauses when the hero is off screen or the tab is hidden. With reduced motion it draws one still frame.
 * Returns a cleanup function; returns a no-op if WebGL is unavailable (the CSS gradient behind it shows instead).
 */

const VERTEX = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`

const FRAGMENT = `
precision highp float;
uniform float uTime;
uniform vec2 uMouse;       // 0..1, y up
uniform vec2 uResolution;
varying vec2 vUv;

// 2D simplex noise by Ashima Arts / Stefan Gustavson (MIT licence), github.com/ashima/webgl-noise
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
  vec2 uv = vUv * aspect;
  vec2 mouse = uMouse * aspect;

  // the field bends a little around the cursor
  float dist = distance(uv, mouse);
  vec2 warp = (uv - mouse) * smoothstep(0.5, 0.0, dist) * 0.12;

  // three octaves drifting at different speeds and directions: patches melt, merge and split
  float n = snoise(uv * 1.8 + warp + vec2(uTime * 0.10, uTime * 0.04));
  n += snoise(uv * 3.8 - vec2(uTime * 0.07, -uTime * 0.03)) * 0.55;
  n += snoise(uv * 8.0 + uTime * 0.05) * 0.25;

  // Folia palette, darkest to lightest
  vec3 deep      = vec3(0.047, 0.118, 0.098); // #0c1e19
  vec3 forest    = vec3(0.075, 0.173, 0.141); // #132c24
  vec3 moss      = vec3(0.149, 0.271, 0.231); // #26453b
  vec3 pine      = vec3(0.224, 0.482, 0.408); // #397b68
  vec3 pineLight = vec3(0.459, 0.690, 0.580); // #75b094
  vec3 lime      = vec3(0.698, 0.929, 0.592); // #b2ed97

  float t = smoothstep(-1.0, 1.0, n);
  vec3 col = mix(deep, forest, smoothstep(0.0, 0.35, t));
  col = mix(col, moss, smoothstep(0.3, 0.6, t));
  col = mix(col, pine, smoothstep(0.55, 0.85, t));
  col = mix(col, pineLight, smoothstep(0.82, 1.0, t) * 0.6);

  // soft lime bloom that follows the cursor
  col = mix(col, lime, smoothstep(0.35, 0.0, dist) * 0.16);

  // gentle vignette
  float vig = smoothstep(1.2, 0.35, length((vUv - 0.5) * aspect) * 1.3);
  col *= mix(0.8, 1.0, vig);

  gl_FragColor = vec4(col, 1.0);
}`

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

export function startFoliage(canvas: HTMLCanvasElement, reducedMotion: boolean): () => void {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, powerPreference: 'low-power' })
  if (!gl) return () => {}

  // GPU objects; rebuilt whenever the context comes back after a loss
  let program: WebGLProgram | null = null
  let buffer: WebGLBuffer | null = null
  let shaders: WebGLShader[] = []
  let uTime: WebGLUniformLocation | null = null
  let uMouse: WebGLUniformLocation | null = null
  let uResolution: WebGLUniformLocation | null = null

  const setup = (): boolean => {
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX)
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
    program = gl.createProgram()
    if (!vs || !fs || !program) return false
    shaders = [vs, fs]
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false
    gl.useProgram(program)
    // one triangle that covers the whole canvas
    buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const aPos = gl.getAttribLocation(program, 'aPos')
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)
    uTime = gl.getUniformLocation(program, 'uTime')
    uMouse = gl.getUniformLocation(program, 'uMouse')
    uResolution = gl.getUniformLocation(program, 'uResolution')
    canvas.width = 0 // force the next draw to set the viewport
    return true
  }

  // a canvas whose context is lost (or not yet drawn) paints white; keep it hidden until a real frame exists
  canvas.style.visibility = 'hidden'
  let ready = !gl.isContextLost() && setup()

  const mouse = { x: 0.72, y: 0.55 } // eased position actually drawn
  const target = { x: 0.72, y: 0.55 } // where the pointer is
  let time = 8 // start mid-flow so the first frame already looks like foliage
  let last = 0
  let raf = 0
  let visible = true

  // the image is a soft blur by design: half resolution (the browser scales it up) and about 30 fps look the
  // same and cost a fraction of the GPU time, which matters now it can sit behind whole pages for hours
  const RES = 0.5
  const FRAME_MS = 1000 / 30
  let lastDraw = 0
  const draw = () => {
    if (!ready || gl.isContextLost()) return
    const w = Math.max(1, Math.round(canvas.clientWidth * RES))
    const h = Math.max(1, Math.round(canvas.clientHeight * RES))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
      gl.viewport(0, 0, w, h)
    }
    gl.uniform2f(uResolution, w, h)
    gl.uniform1f(uTime, time)
    gl.uniform2f(uMouse, mouse.x, mouse.y)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (canvas.style.visibility) canvas.style.visibility = ''
  }

  const frame = (now: number) => {
    raf = 0
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
    last = now
    time += dt
    mouse.x += (target.x - mouse.x) * 0.06
    mouse.y += (target.y - mouse.y) * 0.06
    if (now - lastDraw >= FRAME_MS) { lastDraw = now; draw() }
    if (visible && !document.hidden) raf = requestAnimationFrame(frame)
  }

  const play = () => {
    if (reducedMotion || raf || !visible || document.hidden || !ready) return
    last = 0
    raf = requestAnimationFrame(frame)
  }

  const onPointer = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    target.x = (e.clientX - r.left) / r.width
    target.y = 1 - (e.clientY - r.top) / r.height
  }

  // Browsers can drop a WebGL context at any time (a GPU reset, or Chrome clearing GPU caches when a response
  // carries Clear-Site-Data). preventDefault asks for it back; when it returns, rebuild and carry on.
  const onLost = (e: Event) => {
    e.preventDefault()
    ready = false
    canvas.style.visibility = 'hidden'
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }
  const onRestored = () => {
    ready = setup()
    draw()
    play()
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)

  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    if (visible) play()
  })
  io.observe(canvas)
  const ro = new ResizeObserver(() => { if (reducedMotion || !raf) draw() })
  ro.observe(canvas)
  document.addEventListener('visibilitychange', play)
  if (!reducedMotion) window.addEventListener('pointermove', onPointer, { passive: true })

  draw()
  play()

  return () => {
    if (raf) cancelAnimationFrame(raf)
    io.disconnect()
    ro.disconnect()
    canvas.removeEventListener('webglcontextlost', onLost)
    canvas.removeEventListener('webglcontextrestored', onRestored)
    document.removeEventListener('visibilitychange', play)
    window.removeEventListener('pointermove', onPointer)
    // free our own objects only: a canvas hands back the same context if the component mounts again
    if (!gl.isContextLost()) {
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
      shaders.forEach((sh) => gl.deleteShader(sh))
    }
  }
}
