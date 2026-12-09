// The probe: while the pointer is over the study's skin, a small label at the point under it says the pressure
// coefficient, the pressure and the wall shear there. The main side reads them from the drawn build (`main/probe.ts`), by
// the ray from the pointer, so that the layer holds no geometry. On the main content the pointer's pick says it is on an
// item's skin; on the friction alternate, where nothing is picked, a target the box of the skin makes the pointer heard,
// and the ray says whether it is on the skin. Over anything else, the layer's own arrows and grid included, there is no
// label: a value of the nearest skin would be one of another place.

import type { Vec3 } from '@molda/sdk'
import type { Layer } from '@molda/sdk/ui'
import type { Object3D } from 'three'
import type { ProbeAnswer } from '../main/probe'
import { figure } from '../main/words'

/** The least time between two questions, ms: at most 20 a second. */
const EVERY_MS = 50

export interface ProbeAsk {
  study: string
  build: number
  /** From the eye through the pointer, in the item's frame. */
  ray: { origin: Vec3; direction: Vec3 }
  /** The item's skin the pick was on; none on a content with nothing to pick. */
  node?: string
}

export interface ProbeOptions {
  /** The study's id. */
  study: string
  /** What the layer's scene draws of the study: null for the main content, else an alternate's name. */
  alternate: string | null
  /** The items of the study, which are the nodes of its skin. */
  nodes(): string[]
  /** What the pointer is heard by, where the content has nothing to pick: the object of the layer's targets. */
  target: Object3D | null
  /** The build that is drawn; null for none. */
  build(): number | null
  ask(body: ProbeAsk): Promise<ProbeAnswer | null>
  /** Whether something of the layer's own is in front of the skin, `t` along the ray: an arrow the pointer is over. */
  behind(ray: ProbeAsk['ray'], t: number): boolean
  /** The label's words at a point of the layer's frame, and what gives it back. */
  label(text: string, at: Vec3): Object3D
  dispose(label: Object3D): void
}

/** The words of a value: "Cp -0.42, -196 Pa, shear 1.3 Pa"; through a part, "41.2 Pa, shear 1.3 Pa". */
export const probeWords = ({ cp, pa, shear_pa }: Pick<ProbeAnswer, 'cp' | 'pa' | 'shear_pa'>): string =>
  `${cp === null ? '' : `Cp ${figure(cp)}, `}${figure(pa)} Pa${shear_pa === null ? '' : `, shear ${figure(shear_pa)} Pa`}`

/** Has a layer of a study answer the pointer. Returns what takes it off, with its label. */
export function attachProbe(layer: Layer, { study, alternate, nodes, target, build, ask, behind, label, dispose }: ProbeOptions): () => void {
  let shown: Object3D | null = null
  /** The newest ray not yet asked of, and the item it was on. */
  let wanted: { ray: ProbeAsk['ray']; node?: string } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let out = false
  let askedAt = -Infinity
  /** Counts the times the pointer has gone: an answer to a question asked before the last is not drawn. */
  let visit = 0

  function show(next: Object3D | null): void {
    if (!next && !shown) return
    // One the layer has cleared away since has been given back with it.
    if (shown?.parent === layer.group) {
      layer.group.remove(shown)
      dispose(shown)
    }
    shown = next
    if (next) layer.group.add(next)
    layer.redraw()
  }

  function pump(): void {
    if (out || timer !== undefined || !wanted) return
    const wait = askedAt + EVERY_MS - Date.now()
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = undefined
        pump()
      }, wait)
      return
    }
    const { ray, node } = wanted
    wanted = null
    const number = build()
    if (number === null) return
    const at = visit
    const current = (): boolean => at === visit && build() === number
    out = true
    askedAt = Date.now()
    void ask({ study, build: number, ray, ...(node === undefined ? {} : { node }) })
      .then(
        (found) => {
          if (!current()) return
          // Something of the layer's own in front of the skin is what the pointer is over, not the skin.
          show(found && !behind(ray, found.t) ? label(probeWords(found), found.point) : null)
        },
        () => {
          if (current()) show(null)
        }
      )
      .catch((e: unknown) => console.error(e))
      .finally(() => {
        out = false
        pump()
      })
  }

  function gone(): void {
    visit++
    wanted = null
    clearTimeout(timer)
    timer = undefined
    show(null)
  }

  const off = layer.onPointer((e) => {
    // Where the pointer is on a skin to ask of: an item's, by the pick, or the box that a content with no pick is heard by.
    let skin: { node?: string } | null = null
    if (alternate === null) {
      const rest = e.ref?.startsWith(`${study}/`) ? e.ref.slice(study.length + 1) : null
      if (rest !== null && e.point && nodes().includes(rest)) skin = { node: rest }
    } else if (target !== null && e.target === target) skin = {}
    if (!skin) {
      if (e.type !== 'down') gone()
      return
    }
    if (e.type !== 'move') return
    wanted = { ray: { origin: [...e.ray.origin], direction: [...e.ray.direction] }, ...skin }
    pump()
  })

  return () => {
    off()
    gone()
  }
}
