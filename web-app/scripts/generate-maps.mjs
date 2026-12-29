// Small synthetic elevation grids, 8-bit grayscale, no real-world scale.
import { writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'

const { exp, sin, cos, abs, hypot } = Math
const size = 161
const ridge = (d, w) => exp(-(d * d) / (w * w))
const surfaces = {
  valley(x, y) {
    const bank = x - 0.22 * sin(3 * y + 1)
    return 0.025 + 0.05 * cos(4 * x) + 0.55 * ridge(bank - 0.64, 0.31) * (1 - y * 0.6)
      + 0.68 * ridge(bank + 0.68, 0.34) * (1 - 0.35 * sin(y * 4 + 2))
  },
  ridges: (x, y) => 0.1 + 0.84 * (1 - abs(sin(6 * x + 2 * y + sin(y * 5)))) ** 1.3,
  plains: (x, y) => 0.13 + 0.06 * cos(x * 4 + y * 1.6) + 0.035 * sin(6 * y),
  islands: (x, y) => 0.86 * ridge(hypot(x + 0.48, y - 0.2), 0.43)
    + 0.95 * ridge(hypot(x - 0.4, y + 0.47), 0.36)
    + 0.56 * ridge(hypot(x - 0.56, y - 0.52), 0.29) - 0.1,
}

function chunk(tag, data) {
  const buf = Buffer.alloc(data.length + 12)
  buf.writeUInt32BE(data.length)
  buf.write(tag, 4)
  data.copy(buf, 8)
  buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4)
  return buf
}

const header = Buffer.alloc(13)
header.writeUInt32BE(size, 0)
header.writeUInt32BE(size, 4)
header[8] = 8
for (const [name, elevation] of Object.entries(surfaces)) {
  const data = Buffer.alloc(size * (size + 1))
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = 2 * i / (size - 1) - 1
      const y = 2 * j / (size - 1) - 1
      const detail = [5, 11, 19, 37, 73].reduce((v, f) =>
        v + 1.45 / f * sin(x * f + 2 * sin(y * f * 0.7)) * cos(y * f + sin(x * f)), 0)
      const z = elevation(x, y) * (1 + detail)
      data[j * (size + 1) + i + 1] = Math.round(255 * Math.max(0, Math.min(z, 1)))
    }
  }
  writeFileSync(new URL('../public/maps/' + name + '.png', import.meta.url), Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(data, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]))
}
