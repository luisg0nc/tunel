// What a study draws over its items in 3D, in the study's frame, which is the first item's: an arrow for the wind,
// ahead of the items, along the way the air moves; the ground as a faint grid where the solve put it; and an arrow
// from the centre of the force on each item, along that force and as long as it is strong, with its size. Everything is
// sized by the length the coefficients were held to, and the words are drawn in pixels. It reads the numbers of the
// build its scene says to draw from the main side (`window.ts`), and again when the scene says it is another. The probe
// is in it too, on the main content and on the friction alternate (`probe.ts`); under any other alternate it draws nothing,
// and under friction nothing but the probe.

import type { Layer, LayerContext, UiHost } from '@molda/sdk/ui'
import type * as Three from 'three'
import type { ProbeAnswer } from '../main/probe'
import type { FlowShown, ThroughDrawn } from '../main/window'
import { figure, kmh } from '../main/words'
import { attachProbe, type ProbeAsk } from './probe'

type Drawn = NonNullable<FlowShown['drawn']>
/** What a layer holds of the build it draws: a thing in the wind, or air through a part. */
type Held = Drawn | ThroughDrawn
const isThrough = (held: Held): held is ThroughDrawn => 'places' in held

/** An opening's arrow, as a share of the part's span: the furthest two openings lie apart, or four roots of the largest area. */
const OPENING_ARROW = 0.25

/** The wind's arrow, and the longest force's, as shares of the length the coefficients are held to. */
const WIND_ARROW = 0.3
const FORCE_ARROW = 0.35
/** The shortest a force's arrow is drawn, as a share of the longest. */
const LEAST_FORCE = 0.12
/** How far upwind of the centre of the forces the wind's arrow ends, as a share of that length. */
const WIND_AHEAD = 0.7
/** Lines of the ground's grid on each side of the middle, each a quarter of that length from the next. */
const GRID_HALF = 6
const CHIP_FONT_PX = 12
const CHIP_PAD_PX = 5
const CHIP_HEIGHT_PX = 20
/** Over the items, whatever is in front. */
const ON_TOP = 900

const token = (name: string, otherwise: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || otherwise

/** The second of each is for where the page does not say. */
const colours = () => ({
  accent: token('--accent', '#f5c400'),
  ink: token('--ink', '#1d1b18'),
  raised: token('--raised', '#ffffff'),
  line: token('--line-2', '#b9b2a6'),
  font: token('--font-mono', 'monospace')
})

type Colours = ReturnType<typeof colours>

/** The objects of a study, made with the window's three.js. */
function drawer(three: typeof Three, scheme: Colours, length: number) {
  const vector = (at: readonly number[]): Three.Vector3 => new three.Vector3(at[0], at[1], at[2])
  const Y = new three.Vector3(0, 1, 0)

  function named(name: string, ...inside: Three.Object3D[]): Three.Group {
    const group = new three.Group()
    group.name = name
    if (inside.length > 0) group.add(...inside)
    return group
  }

  /** Drawn on top, and never picked. */
  function onTop<T extends Three.Object3D>(object: T, order = ON_TOP): T {
    object.renderOrder = order
    object.raycast = () => {}
    return object
  }

  const fill = (colour: string): Three.MeshBasicMaterial => new three.MeshBasicMaterial({ color: colour, transparent: true, depthTest: false, depthWrite: false })

  /** Has an object keep its size on screen: `size` is told the millimetres a pixel is where it is. */
  function inPixels<T extends Three.Object3D>(object: T, size: (mm: number) => void): T {
    const screen = new three.Vector2()
    const here = new three.Vector3()
    object.frustumCulled = false
    // Not seen until it has been sized once.
    object.scale.setScalar(1e-6)
    object.onBeforeRender = (renderer, _scene, camera) => {
      const height = renderer.getSize(screen).y
      if (!height) return
      const flat = camera as Three.OrthographicCamera
      const eye = camera as Three.PerspectiveCamera
      const tall = flat.isOrthographicCamera
        ? (flat.top - flat.bottom) / flat.zoom
        : (2 * object.getWorldPosition(here).distanceTo(eye.position) * Math.tan((eye.fov * Math.PI) / 360)) / eye.zoom
      size(tall / height)
      object.updateMatrixWorld()
    }
    return object
  }

  /** A few words hung above a point. */
  function chip(text: string, at: Three.Vector3): Three.Sprite {
    // Roughly what the text takes where there is nothing to measure it with.
    let width = Math.ceil(text.length * CHIP_FONT_PX * 0.62) + 2 * CHIP_PAD_PX
    let map: Three.Texture | null = null
    const canvas = document.createElement('canvas')
    const pen = canvas.getContext('2d')
    if (pen) {
      const font = `${CHIP_FONT_PX}px ${scheme.font}`
      pen.font = font
      width = Math.ceil(pen.measureText(text).width) + 2 * CHIP_PAD_PX
      // Twice the pixels, so that it is sharp on a dense screen.
      canvas.width = width * 2
      canvas.height = CHIP_HEIGHT_PX * 2
      pen.scale(2, 2)
      pen.fillStyle = scheme.raised
      pen.fillRect(0, 0, width, CHIP_HEIGHT_PX)
      pen.strokeStyle = scheme.line
      pen.strokeRect(0.5, 0.5, width - 1, CHIP_HEIGHT_PX - 1)
      pen.font = font
      pen.textBaseline = 'middle'
      pen.fillStyle = scheme.ink
      pen.fillText(text, CHIP_PAD_PX, CHIP_HEIGHT_PX / 2 + 0.5)
      map = new three.CanvasTexture(canvas)
      map.colorSpace = three.SRGBColorSpace
    }
    const sprite = new three.Sprite(new three.SpriteMaterial({ map, color: map ? '#ffffff' : scheme.ink, transparent: true, depthTest: false, depthWrite: false }))
    sprite.name = 'chip'
    sprite.userData = { text }
    sprite.position.copy(at)
    sprite.center.set(0.5, -0.3)
    onTop(sprite, ON_TOP + 1)
    return inPixels(sprite, (mm) => sprite.scale.set(width * mm, CHIP_HEIGHT_PX * mm, 1))
  }

  /** A solid arrow: the accent is a fill alone, so it is no line. */
  function arrow(from: Three.Vector3, to: Three.Vector3, colour: string): Three.Group {
    const along = to.clone().sub(from)
    const long = along.length()
    along.normalize()
    const head = long * 0.35
    const piece = (geometry: Three.BufferGeometry, centre: number): Three.Mesh => {
      const mesh = onTop(new three.Mesh(geometry, fill(colour)))
      mesh.position.copy(from).addScaledVector(along, centre)
      mesh.quaternion.setFromUnitVectors(Y, along)
      return mesh
    }
    const group = named(
      'arrow',
      piece(new three.CylinderGeometry(long * 0.045, long * 0.045, long - head, 12), (long - head) / 2),
      piece(new three.ConeGeometry(long * 0.13, head, 16), long - head / 2)
    )
    group.userData = { from: from.toArray(), to: to.toArray() }
    return group
  }

  /** The way the air moves, ahead of the items, with its speed. */
  function wind({ result }: Drawn): Three.Group {
    const way = vector(result.wind.direction).normalize()
    const tip = vector(result.forces.total.centre_mm).addScaledVector(way, -WIND_AHEAD * length)
    const tail = tip.clone().addScaledVector(way, -WIND_ARROW * length)
    return named('wind', arrow(tail, tip, scheme.ink), chip(`${figure(kmh(result.wind.speed_ms))} km/h`, tail))
  }

  /** The plane the air runs along, as a grid of faint lines across the way up, `length / 4` apart. */
  function ground({ result }: Drawn): Three.Group | null {
    if (result.ground === null) return null
    const up = vector(result.up).normalize()
    const across = Math.abs(up.x) < 0.9 ? new three.Vector3(1, 0, 0) : new three.Vector3(0, 1, 0)
    const u = across.clone().addScaledVector(up, -across.dot(up)).normalize()
    const v = up.clone().cross(u)
    const centre = vector(result.forces.total.centre_mm)
    // The middle of the grid is under the forces, on the plane.
    const middle = centre.clone().addScaledVector(up, result.ground.offset_mm - centre.dot(up))
    const apart = length / 4
    const points: number[] = []
    const reach = GRID_HALF * apart
    for (let i = -GRID_HALF; i <= GRID_HALF; i++) {
      for (const [along, step] of [[u, v], [v, u]] as const) {
        const a = middle.clone().addScaledVector(step, i * apart).addScaledVector(along, -reach)
        const b = middle.clone().addScaledVector(step, i * apart).addScaledVector(along, reach)
        points.push(a.x, a.y, a.z, b.x, b.y, b.z)
      }
    }
    const geometry = new three.BufferGeometry()
    geometry.setAttribute('position', new three.Float32BufferAttribute(points, 3))
    const lines = new three.LineSegments(geometry, new three.LineBasicMaterial({ color: scheme.line, transparent: true, opacity: 0.45, depthWrite: false }))
    lines.name = 'grid'
    lines.raycast = () => {}
    return named('ground', lines)
  }

  /** An arrow from the centre of each item's force, along it, as long as it is strong beside the strongest. */
  function forces({ result }: Drawn): Three.Group[] {
    const all = Object.entries(result.forces.items)
    const strongest = Math.max(...all.map(([, f]) => Math.hypot(...f.force_n)), 0)
    if (!(strongest > 0)) return []
    return all.flatMap(([id, f]) => {
      const size = Math.hypot(...f.force_n)
      if (!(size > 0)) return []
      const from = vector(f.centre_mm)
      const to = from.clone().addScaledVector(vector(f.force_n).normalize(), FORCE_ARROW * length * Math.max(size / strongest, LEAST_FORCE))
      return [named(`force:${id}`, arrow(from, to, scheme.accent), chip(`${id} ${figure(size)} N`, to))]
    })
  }

  /**
   * An arrow at each opening: an inlet's points into the part and ends at the middle of its faces, an outlet's starts
   * there and points out, each with its name and flow. An opening whose faces face apart has the words alone.
   */
  function openings({ places, result }: ThroughDrawn): Three.Group[] {
    const span = Math.max(
      ...places.flatMap((a) => places.map((b) => Math.hypot(a.centre[0] - b.centre[0], a.centre[1] - b.centre[1], a.centre[2] - b.centre[2]))),
      4 * Math.sqrt(Math.max(...places.map((one) => one.area_mm2), 0))
    )
    const long = OPENING_ARROW * span
    return places.flatMap((place) => {
      const found = result.openings.find((one) => one.name === place.name)
      const words = `${place.name}${found ? ` ${figure(found.flow_m3s * 1000)} l/s` : ''}`
      const middle = vector(place.centre)
      if (!place.normal || !(long > 0)) return [named(`opening:${place.name}`, chip(words, middle))]
      const out = vector(place.normal).normalize().multiplyScalar(long)
      const inlet = place.kind === 'inlet'
      const [from, to] = inlet ? [middle.clone().add(out), middle] : [middle, middle.clone().add(out)]
      return [named(`opening:${place.name}`, arrow(from, to, inlet ? scheme.ink : scheme.accent), chip(words, inlet ? from : to))]
    })
  }

  return { wind, ground, forces, openings, chip }
}

/** What a study is drawn with: the length that sizes it, which is the thing's, and never nothing. */
const lengthOf = ({ result }: Drawn): number => (result.reference.length_mm > 0 ? result.reference.length_mm : 1000)

function objects(three: typeof Three, drawn: Held): Three.Object3D[] {
  if (isThrough(drawn)) return drawer(three, colours(), 1).openings(drawn)
  const make = drawer(three, colours(), lengthOf(drawn))
  const ground = make.ground(drawn)
  return [make.wind(drawn), ...(ground ? [ground] : []), ...make.forces(drawn)]
}

/** How much bigger than the skin's box the target that hears the pointer is, so that no edge of it is missed: a share and mm. */
const BOX_MARGIN = 0.02
const BOX_MARGIN_MM = 1

/**
 * Whether something the layer drew itself is in front of the skin the pointer's ray meets, `t` along it: an arrow or a
 * line of the grid, which the app never picks. It raycasts the objects as they are, since the layer made them unpickable.
 * The group is in the item's frame, whose lengths are the host's, so `t` is a distance in the world too.
 */
function drawnBefore(three: typeof Three, group: Three.Group, skip: Three.Object3D | null, ray: ProbeAsk['ray'], t: number): boolean {
  group.updateWorldMatrix(true, true)
  const caster = new three.Raycaster(new three.Vector3(...ray.origin).applyMatrix4(group.matrixWorld), new three.Vector3(...ray.direction).transformDirection(group.matrixWorld))
  caster.params.Line.threshold = 2
  const hits: Three.Intersection[] = []
  group.traverse((one) => {
    if (one === skip) return
    const kind = one as Three.Mesh & Three.Line & { isSprite?: boolean }
    if (kind.isSprite) return
    if (kind.isMesh) three.Mesh.prototype.raycast.call(kind, caster, hits)
    else if (kind.isLine) three.Line.prototype.raycast.call(kind, caster, hits)
  })
  return hits.some((hit) => hit.distance < t)
}

function dispose(object: Three.Object3D): void {
  object.traverse((one) => {
    const { geometry, material, isSprite } = one as Three.Mesh & { isSprite?: boolean }
    // A sprite's geometry is three.js's own, shared by every sprite.
    if (!isSprite) geometry?.dispose()
    for (const made of Array.isArray(material) ? material : material ? [material] : []) {
      ;(made as Three.SpriteMaterial).map?.dispose()
      made.dispose()
    }
  })
}

export function createLayer(host: UiHost): (layer: Layer, ctx: LayerContext) => () => void {
  /**
   * What was last drawn of each study, by project and item. The next scene of it starts with that: a scene a picture is
   * taken of does not wait for what a layer reads.
   */
  const last = new Map<string, Held>()

  return (layer, ctx) => {
    // What the item draws instead of the flow has none of its arrows, and only friction has the probe.
    if (ctx.alternate !== null && ctx.alternate !== 'friction') return () => {}
    const three = host.scene.three
    const arrows = ctx.alternate === null
    const { project, item } = ctx
    const key = `${project.id} ${item.id}`
    const kept = last.get(key)
    // Another build's would be drawn as this one's, as in a side of Compare.
    let held = arrows && kept && kept.build === ctx.build?.number ? kept : null
    let live = true
    let asked = 0
    /** What this layer drew of its own, apart from the probe's label and the target. */
    let mine: Three.Object3D[] = []
    /** Where the pointer is heard by on friction, which has nothing to pick: the box of the skin, not drawn. */
    const area = arrows ? null : new three.Mesh(new three.BufferGeometry(), new three.MeshBasicMaterial({ visible: false }))
    if (area) area.frustumCulled = false

    function draw(): void {
      for (const one of mine) {
        dispose(one)
        layer.group.remove(one)
      }
      mine = held && arrows ? objects(three, held) : []
      if (mine.length > 0) layer.group.add(...mine)
      layer.redraw()
    }

    function hold(drawn: Held | null): void {
      held = drawn
      if (drawn) last.set(key, drawn)
      else last.delete(key)
      draw()
    }

    async function read(): Promise<void> {
      const turn = ++asked
      const current = (): boolean => live && turn === asked
      const build = ctx.build?.number
      if (build === undefined) return hold(null)
      if (held?.build === build) return
      try {
        const { drawn, through } = await host.call<FlowShown>('study', { item: item.id, build })
        if (current()) hold(through ?? drawn)
      } catch (e) {
        // What cannot be read is not drawn, and nothing of an older build is left as if it were this one.
        console.error(e)
        if (current()) hold(null)
      }
    }

    /** Puts the target over the skin of the build drawn, or takes it away where there is none. */
    function cover(box: { min: number[]; max: number[] } | null): void {
      if (!area) return
      if (!box) {
        layer.targets.remove(area)
        layer.group.remove(area)
        area.geometry.dispose()
        area.geometry = new three.BufferGeometry()
        return
      }
      const size = [0, 1, 2].map((k) => (box.max[k]! - box.min[k]!) * (1 + BOX_MARGIN) + 2 * BOX_MARGIN_MM)
      area.geometry.dispose()
      area.geometry = new three.BoxGeometry(size[0], size[1], size[2])
      area.position.set(...([0, 1, 2].map((k) => (box.min[k]! + box.max[k]!) / 2) as [number, number, number]))
      area.updateMatrixWorld()
      if (area.parent !== layer.group) {
        layer.group.add(area)
        layer.targets.add(area)
      }
    }

    async function readBox(): Promise<void> {
      const turn = ++asked
      const build = ctx.build?.number
      if (build === undefined) return cover(null)
      try {
        const box = await host.call<{ min: number[]; max: number[] } | null>('skinBox', { study: item.id, build })
        if (live && turn === asked) cover(box)
      } catch (e) {
        console.error(e)
        if (live && turn === asked) cover(null)
      }
    }

    const make = drawer(three, colours(), 1)
    const probe = attachProbe(layer, {
      study: item.id,
      alternate: ctx.alternate,
      nodes: () => (held ? Object.keys(held.parts) : []),
      target: area,
      build: () => ctx.build?.number ?? null,
      ask: (body) => host.call<ProbeAnswer | null>('probe', body),
      behind: (ray, t) => drawnBefore(three, layer.group, area, ray, t),
      label: (text, at) => make.chip(text, new three.Vector3(...at)),
      dispose
    })

    const theme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
    theme?.addEventListener('change', draw)
    const look = arrows ? read : readBox
    const off = ctx.onBuild(() => void look())
    if (held) draw()
    // A canvas draws with what has loaded and asks for nothing, so the labels are drawn again once their face is there.
    void document.fonts?.load(`${CHIP_FONT_PX}px ${colours().font}`).then(
      () => {
        if (live && held) draw()
      },
      () => {}
    )
    void look()
    return () => {
      live = false
      probe()
      off()
      theme?.removeEventListener('change', draw)
      for (const one of mine) {
        dispose(one)
        layer.group.remove(one)
      }
      mine = []
      if (area) {
        layer.targets.remove(area)
        layer.group.remove(area)
        area.geometry.dispose()
        ;(area.material as Three.Material).dispose()
      }
    }
  }
}

export function registerLayer(host: UiHost): void {
  host.scene.layers.register('flow', { attach: createLayer(host) })
}
