/** A private Mulberry32 stream. Callers own the seed and sequence lifetime. */
export function mulberry32(seed: number) {
  if (!Number.isSafeInteger(seed)) throw new RangeError('seed')
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let x = Math.imul(state ^ (state >>> 15), state | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 0x100000000
  }
}
