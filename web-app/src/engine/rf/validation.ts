// Also validate runtime input arriving across the Worker boundary.
export function finite(name: string, value: number, min = -Infinity, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(name)
  return value
}

export function positive(name: string, value: number) {
  return finite(name, value, Number.MIN_VALUE)
}

export function integer(name: string, value: number, min: number, max: number) {
  if (!Number.isInteger(value)) throw new RangeError(name)
  return finite(name, value, min, max)
}
