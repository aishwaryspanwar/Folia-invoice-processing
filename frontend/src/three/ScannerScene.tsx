import { Edges, Float, Line } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'

export type ScanMode = 'idle' | 'extracting' | 'verifying' | 'matching' | 'decided'

const ACCENT = new THREE.Color('#9fde82') // lime
const DOC_W = 1.5
const DOC_H = 2.1
const NODES: [number, number, number][] = [
  [2.25, 0.85, -0.4],
  [2.55, -0.1, 0.1],
  [2.2, -0.95, -0.3],
]
const N = 650

function rand(seed: number) {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

function Particles({ mode }: { mode: ScanMode }) {
  const ref = useRef<THREE.Points>(null)
  const { base, docT, phase } = useMemo(() => {
    const base = new Float32Array(N * 3)
    const docT = new Float32Array(N * 3)
    const phase = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      const r = 2.4 + rand(i) * 1.8
      const th = rand(i + 1) * Math.PI * 2
      const ph = Math.acos(2 * rand(i + 2) - 1)
      base[i * 3] = r * Math.sin(ph) * Math.cos(th)
      base[i * 3 + 1] = r * Math.cos(ph) * 0.7
      base[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th) - 0.5
      docT[i * 3] = (rand(i + 3) - 0.5) * DOC_W
      docT[i * 3 + 1] = (rand(i + 4) - 0.5) * DOC_H
      docT[i * 3 + 2] = 0.02
      phase[i] = rand(i + 5)
    }
    return { base, docT, phase }
  }, [])
  const positions = useMemo(() => base.slice(), [base])

  useFrame(({ clock }) => {
    const pts = ref.current
    if (!pts) return
    const t = clock.getElapsedTime()
    const attr = pts.geometry.getAttribute('position') as THREE.BufferAttribute
    const arr = attr.array as Float32Array
    const rot = t * 0.05
    const c = Math.cos(rot)
    const s = Math.sin(rot)
    for (let i = 0; i < N; i++) {
      const i3 = i * 3
      const bx = base[i3] * c - base[i3 + 2] * s
      const bz = base[i3] * s + base[i3 + 2] * c
      const by = base[i3 + 1]
      let tx = bx, ty = by, tz = bz
      if (mode === 'extracting') {
        const k = (t * 0.45 + phase[i]) % 1
        const e = k * k * (3 - 2 * k)
        tx = bx + (docT[i3] - bx) * e
        ty = by + (docT[i3 + 1] - by) * e
        tz = bz + (docT[i3 + 2] - bz) * e
      } else if (mode === 'matching' || mode === 'verifying') {
        const node = NODES[i % 3]
        const k = (t * (mode === 'matching' ? 0.5 : 0.25) + phase[i]) % 1
        const sx = docT[i3], sy = docT[i3 + 1], sz = docT[i3 + 2]
        const nx = mode === 'matching' ? node[0] : sx * 1.4
        const ny = mode === 'matching' ? node[1] : sy * 1.1
        const nz = mode === 'matching' ? node[2] : 0.6
        tx = sx + (nx - sx) * k
        ty = sy + (ny - sy) * k + Math.sin(k * Math.PI) * 0.25
        tz = sz + (nz - sz) * k
      }
      arr[i3] += (tx - arr[i3]) * 0.12
      arr[i3 + 1] += (ty - arr[i3 + 1]) * 0.12
      arr[i3 + 2] += (tz - arr[i3 + 2]) * 0.12
    }
    attr.needsUpdate = true
  })

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial size={0.028} color={ACCENT} transparent opacity={0.75} depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation />
    </points>
  )
}

function Doc({ mode, color }: { mode: ScanMode; color: THREE.Color }) {
  const group = useRef<THREE.Group>(null)
  const scan = useRef<THREE.Mesh>(null)
  const mat = useRef<THREE.MeshStandardMaterial>(null)
  const lines = useMemo(
    () =>
      Array.from({ length: 11 }, (_, i) => ({
        y: DOC_H / 2 - 0.32 - i * 0.15,
        w: i === 0 ? 0.7 : i < 3 ? 0.45 : 0.6 + rand(i * 7) * 0.5,
        x: i < 3 ? -0.33 : -0.12,
      })),
    [],
  )

  useFrame(({ clock }, dt) => {
    const t = clock.getElapsedTime()
    const g = group.current
    if (g) {
      const targetY = mode === 'decided' ? -0.42 : Math.sin(t * 0.3) * 0.12
      const targetX = mode === 'decided' ? 0.12 : 0
      g.rotation.y += (targetY - g.rotation.y) * Math.min(1, dt * 3)
      g.rotation.x += (targetX - g.rotation.x) * Math.min(1, dt * 3)
    }
    const sc = scan.current
    if (sc) {
      const active = mode === 'extracting' || mode === 'verifying'
      const speed = mode === 'extracting' ? 1.6 : 0.8
      sc.position.y = Math.sin(t * speed) * (DOC_H / 2 - 0.05)
      const m = sc.material as THREE.MeshBasicMaterial
      m.opacity += ((active ? 0.85 : 0) - m.opacity) * Math.min(1, dt * 6)
    }
    if (mat.current) {
      mat.current.emissive.lerp(mode === 'decided' ? color : ACCENT, Math.min(1, dt * 4))
      const target = mode === 'decided' ? 0.55 : mode === 'idle' ? 0.08 : 0.18
      mat.current.emissiveIntensity += (target - mat.current.emissiveIntensity) * Math.min(1, dt * 4)
    }
  })

  return (
    <group ref={group}>
      <mesh>
        <planeGeometry args={[DOC_W, DOC_H]} />
        <meshStandardMaterial ref={mat} color="#0c2119" transparent opacity={0.55} emissive={ACCENT} emissiveIntensity={0.1} side={THREE.DoubleSide} />
        <Edges color={mode === 'decided' ? color : ACCENT} />
      </mesh>
      {lines.map((l, i) => (
        <mesh key={i} position={[l.x - (0.6 - l.w) / 2 + 0.05, l.y, 0.01]}>
          <planeGeometry args={[l.w, i === 0 ? 0.07 : 0.035]} />
          <meshBasicMaterial color="#e3f7d8" transparent opacity={i === 0 ? 0.55 : 0.22} />
        </mesh>
      ))}
      <mesh position={[0.45, -DOC_H / 2 + 0.3, 0.01]}>
        <planeGeometry args={[0.42, 0.09]} />
        <meshBasicMaterial color={mode === 'decided' ? color : '#e3f7d8'} transparent opacity={0.6} />
      </mesh>
      <mesh ref={scan} position={[0, 0, 0.03]}>
        <planeGeometry args={[DOC_W * 1.08, 0.035]} />
        <meshBasicMaterial color={ACCENT} transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  )
}

function PONodes({ visible }: { visible: boolean }) {
  const group = useRef<THREE.Group>(null)
  useFrame(({ clock }, dt) => {
    const g = group.current
    if (!g) return
    const target = visible ? 1 : 0.0001
    g.scale.setScalar(g.scale.x + (target - g.scale.x) * Math.min(1, dt * 5))
    g.children.forEach((c, i) => {
      if (c.type === 'Mesh') c.rotation.y = clock.getElapsedTime() * (0.6 + i * 0.1)
    })
  })
  return (
    <group ref={group} scale={0.0001}>
      {NODES.map((p, i) => (
        <mesh key={i} position={p}>
          <icosahedronGeometry args={[0.13, 0]} />
          <meshStandardMaterial color="#0f2a22" emissive={ACCENT} emissiveIntensity={0.9} wireframe={i !== 1} />
        </mesh>
      ))}
      {NODES.map((p, i) => (
        <Line key={`l${i}`} points={[[0.75, 0, 0], p]} color="#b2ed97" lineWidth={1} transparent opacity={i === 1 ? 0.7 : 0.25} dashed={i !== 1} dashSize={0.08} gapSize={0.06} />
      ))}
    </group>
  )
}

export default function ScannerScene({ mode, decisionColor }: { mode: ScanMode; decisionColor?: string }) {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible')
  useEffect(() => {
    const on = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  const color = useMemo(() => new THREE.Color(decisionColor ?? '#9fde82'), [decisionColor])

  return (
    <Canvas
      dpr={[1, 1.5]}
      frameloop={visible ? 'always' : 'never'}
      camera={{ position: [0.6, 0, 5.2], fov: 40 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
      aria-hidden
    >
      <ambientLight intensity={0.6} />
      <pointLight position={[3, 3, 4]} intensity={18} color="#e3f7d8" />
      <pointLight position={[-3, -2, 2]} intensity={8} color="#397b68" />
      <Float speed={mode === 'idle' ? 1.4 : 0.6} rotationIntensity={0.15} floatIntensity={mode === 'idle' ? 0.5 : 0.15}>
        <Doc mode={mode} color={color} />
      </Float>
      <PONodes visible={mode === 'matching'} />
      <Particles mode={mode} />
    </Canvas>
  )
}
