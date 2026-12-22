// For the tests: the studies the tests start from, as flow.json has them. With no Node in it, so that the window's tests
// use them too.

/** The study as the spec has it: two parts in a wind of 100 km/h on a road. */
export const FLOW = {
  format: 1,
  type: 'outside',
  items: ['body', 'wing'],
  wind: { speed_ms: 27.8, ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0 },
  ground: { at: 'lowest', moving: true },
  air: { density: 1.225, viscosity: 1.5e-5 },
  mesh: 'quick',
  reference: { area_mm2: null, length_mm: null },
  note: '100 km/h, track ride height'
}

/** A through study of the part `manifold`, whose body `air` is the air: one inlet and two outlets, on its faces 1, 4 and 5. */
export const THROUGH = {
  format: 1,
  type: 'through',
  items: ['manifold'],
  body: 'air',
  of_build: 12,
  inlets: [{ name: 'in', faces: ['manifold/air/F1'], speed_ms: 6 }],
  outlets: [
    { name: 'left', faces: ['manifold/air/F4'], pressure_pa: 0 },
    { name: 'right', faces: ['manifold/air/F5'], pressure_pa: 0 }
  ],
  air: { density: 1.225, viscosity: 1.5e-5 },
  mesh: 'quick',
  note: ''
}
