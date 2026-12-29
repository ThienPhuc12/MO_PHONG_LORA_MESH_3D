import { describe, expect, it } from 'vitest'
import { createLayout } from '../engine/sim/preview'
import { protocols } from '../engine/protocols'

describe('Bố cục mẫu', () => {
  it('cho cùng kết quả khi chạy lại cùng seed', () => {
    const a = createLayout({ count: 6, seed: 42 })
    const b = createLayout({ count: 6, seed: 43 })
    expect(a).not.toEqual(b)
    expect(createLayout({ count: 6, seed: 42 })).toEqual(a)
  })
  it.each([1, 2, 6, 8, 11, 12])('đặt %i nút trong địa hình và không trùng ID', (count) => {
    const nodes = createLayout({ count, seed: 0 })
    expect(new Set(nodes.map(node => node.id)).size).toBe(count)
    for (const { u, v } of nodes) {
      expect(u > 0 && u < 1 && v > 0 && v < 1).toBe(true)
    }
  })
  it.each([-1, 0, 2.5, 13, NaN])('từ chối số nút không hợp lệ %s', (count) => {
    expect(() => createLayout({ count, seed: 42 })).toThrow(RangeError)
  })
  it('từ chối seed không hữu hạn', () => {
    expect(() => createLayout({ count: 6, seed: Infinity })).toThrow(RangeError)
  })
})

it('giữ đủ tên năm giao thức trong kế hoạch', () => {
  expect(protocols).toEqual(['LoRaP2P', 'Meshtastic', 'MeshCore', 'LoRaMesher', 'MeshPhyr'])
})
