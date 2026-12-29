import { expect, it } from 'vitest'

it('engine chỉ tham chiếu các mô-đun TypeScript nội bộ', () => {
  const files = import.meta.glob('../engine/**/*.ts', {
    eager: true, query: '?raw', import: 'default',
  }) as Record<string, string>
  expect(Object.keys(files).length).toBeGreaterThan(0)
  for (const [file, source] of Object.entries(files)) {
    for (const match of source.matchAll(/(?:\bfrom\s*|\b(?:import|require)\s*\(?\s*)['"]([^'"]+)['"]/g)) {
      expect(match[1], file).toMatch(/^\.\.?\//)
    }
  }
})
