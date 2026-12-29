import { useEffect } from 'react'
import { create } from 'zustand'
import type { DeviceSnapshot, SimEvent, SimInput, Weather } from '../engine/sim'
import { mulberry32 } from '../engine/sim/random'
import { Metrics, type Totals } from '../engine/sim/metrics'
import { SimulationClient } from '../workers/client'
import { configFor, configB, edit, scene, updateNode, useArena } from '../store/arena'
import { impulseDb } from './vfx/events'
import { FLASH_SEED, PairedRun, type Sample, type Side } from './comparison/match'

export type VisualEvent = SimEvent & { index: number; born: number; side?: Side }
interface Live {
  events: VisualEvent[]
  eventsB: VisualEvent[]
  strikes: VisualEvent[]
  snapshot?: DeviceSnapshot
  focus?: VisualEvent
  totals: Totals
  other?: Totals
  match?: PairedRun
  sample?: Sample
  riseDb: number
  time: number
  fps: number
}
const empty = () => ({
  events: [],
  eventsB: [],
  strikes: [],
  riseDb: 0,
  time: 0,
  totals: new Metrics([]).at(0),
  snapshot: undefined,
  focus: undefined,
  other: undefined,
  match: undefined,
  sample: undefined,
})
export const useLive = create<Live>(() => ({ ...empty(), fps: 0 }))
export const focusPacket = (focus?: VisualEvent) => useLive.setState({ focus })
export const clock = { sim: 0, view: 0 }
let dirty = true,
  steps = 0,
  requested = 0
let pending: { at: number; input: SimInput }[] = []
export function stepMillisecond() {
  if (scene().paused) {
    steps++
    dirty = true
  }
}
export function issue(input: SimInput) {
  pending.push({ input, at: requested })
  dirty = true
}
export function setWeather(condition: Weather) {
  issue({ type: 'WEATHER', condition })
  edit({ weather: condition })
}
export function setPower(id: number, alive: boolean) {
  issue({ type: alive ? 'REVIVE' : 'KILL', nodeId: id })
  updateNode(id, { alive }, false)
}

export function usePlayback() {
  const revision = useArena((s) => s.revision)
  useEffect(() => {
    clock.sim = clock.view = requested = steps = 0
    useLive.setState(empty())
    const s = scene()
    pending = s.timeline.slice()
    if (!s.nodes.length) return
    const random = mulberry32(FLASH_SEED)
    let index = 0,
      frame = 0,
      nextFlash = 0,
      lastHud = -100,
      lastQuery = -100,
      last = performance.now()
    let alive = true,
      selected = 0,
      failed = false
    dirty = true
    const primary = configFor(s)
    const match = s.comparison ? new PairedRun({ A: primary, B: configB(s) }, s.terrain.key) : undefined
    const configs = match ? [primary, match.configs.B] : [primary]
    const counter = new Metrics(primary.nodes)
    const complete = configs.map(() => false)
    let boundary = 0,
      snapshot: DeviceSnapshot | undefined
    const single: SimEvent[] = []
    const visual = (events: SimEvent[], side: Side) =>
      events
        .filter((e) => e.type !== 'WORK_START' && (match || e.type !== 'MESSAGE_START'))
        .map((e) => ({ ...e, index: index++, born: clock.view, side }))
    const publish = (events: SimEvent[], otherEvents: SimEvent[], sample?: Sample) => {
      clock.sim = boundary
      const a = visual(events, 'A'),
        b = visual(otherEvents, 'B')
      for (const e of a)
        if (e.type === 'NODE_STATE' && scene().nodes.find((n) => n.id === e.nodeId)?.alive !== e.alive)
          updateNode(e.nodeId!, { alive: e.alive }, false)
      const live = useLive.getState(),
        next: Partial<Live> = {}
      if (snapshot) {
        next.snapshot = snapshot
        snapshot = undefined
      }
      if (a.length) next.events = live.events.concat(a).slice(-600)
      if (b.length) next.eventsB = live.eventsB.concat(b).slice(-600)
      const strikes = a.filter((e) => e.type === 'LIGHTNING')
      if (strikes.length)
        next.strikes = live.strikes.filter((e) => e.atMs + e.durationMs! > boundary).concat(strikes)
      const riseDb = impulseDb(boundary, next.strikes ?? live.strikes)
      if (riseDb !== live.riseDb) next.riseDb = riseDb
      if (live.focus?.type === 'TX_START') {
        const rx = a.find((e) => e.type.startsWith('RX_') && e.txId === live.focus!.txId)
        if (rx) next.focus = rx
      }
      if (clock.view - lastHud >= 64 || scene().paused || a.length || b.length) {
        lastHud = clock.view
        Object.assign(next, {
          time: boundary,
          match,
          sample,
          totals: sample?.A ?? counter.at(boundary),
          other: sample?.B,
        })
      }
      if (Object.keys(next).length) useLive.setState(next)
    }
    const stop = (message: string) => {
      if (alive) {
        failed = true
        edit({ error: message, paused: true })
      }
    }
    const clients = configs.map(
      (config, i) =>
        new SimulationClient(
          config,
          (batch) => {
            if (!alive || failed) return
            complete[i] = batch.done
            if (i === 0 && batch.snapshot) snapshot = batch.snapshot
            if (match) {
              try {
                const sample = match.accept(i ? 'B' : 'A', batch)
                if (sample) publish(match.lastEvents.A, match.lastEvents.B, sample)
              } catch (e) {
                stop(String(e))
              }
            } else {
              counter.ingest(batch.events)
              single.push(...batch.events)
              if (batch.done) publish(single.splice(0), [])
            }
          },
          stop,
        ),
    )
    // Inputs arriving during a partially drained batch wait for the next paired advance.
    const flush = () => {
      for (const { input, at } of pending) {
        if (match)
          match.schedule(at, input, (side, t, cmd) => clients[side === 'A' ? 0 : 1]!.schedule(cmd, t))
        else clients[0]!.schedule(input, at)
      }
      pending = []
    }
    flush()
    const tick = (now: number) => {
      if (failed) return
      const { speed, paused, weather, selected: id } = scene()
      const dt = Math.max(0, Math.min(now - last, 160))
      last = now
      if (weather !== 'Storm') nextFlash = 0
      else if (!nextFlash) nextFlash = requested + 650 + random() * 900
      if (!paused || steps) {
        clock.view += paused ? steps : dt
        requested += paused ? steps : dt * speed
        steps = 0
        if (nextFlash && requested >= nextFlash) {
          pending.push({ at: nextFlash, input: { type: 'LIGHTNING', durationMs: 360 } })
          nextFlash += 2700 + random() * 3900
        }
      }
      if (selected !== id) {
        dirty = true
        lastQuery = -100
        selected = id
      }
      if (complete.every(Boolean) && (!paused || dirty || requested > boundary)) {
        flush()
        boundary = requested
        dirty = false
        complete.fill(false)
      }
      clients.forEach((c, i) => {
        if (complete[i]) return
        const inspect = i === 0 && (paused || clock.view - lastQuery >= 35)
        if (c.tick(boundary, inspect ? id : undefined) && inspect) lastQuery = clock.view
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      alive = false
      cancelAnimationFrame(frame)
      clients.forEach((c) => c.dispose())
    }
  }, [revision])
}
