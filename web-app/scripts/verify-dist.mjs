import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'

// Run the actual bundled browser Worker on a second thread. Only the transport
// is adapted. Structured cloning and the production command handler still run.
if (!isMainThread) {
  globalThis.self = { postMessage: (reply) => parentPort.postMessage(reply) }
  await import(workerData)
  parentPort.on('message', (data) => self.onmessage({ data }))
} else {
  const files = await readdir('dist', { recursive: true, withFileTypes: true })
  const assets = files.filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).split(sep).join('/'))
  assert(assets.length <= 20000, 'Pages Free file count')
  assert(!assets.includes('dist/404.html'), 'Pages native SPA fallback requires no root 404.html')
  assert(
    !assets.some((p) => /\/(?:references|docs|\.agents|node_modules|\.wrangler|src)\//.test(p)),
    'Non-public sources in dist',
  )
  const html = await readFile('dist/index.html', 'utf8')
  assert(!html.includes('/assets/recharts-'), 'Charts must load on demand')
  for (const match of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    assert(assets.includes('dist' + match[1]), 'Missing ' + match[1])
  }
  for (const group of ['three', 'three-core', 'recharts', 'react-vendor', 'sim.worker']) {
    assert(
      assets.some(
        (p) =>
          p.startsWith('dist/assets/' + group + '-') &&
          p.endsWith('.js') &&
          !(group === 'three' && p.includes('three-core-')),
      ),
      'Missing ' + group,
    )
  }
  let total = 0,
    largest = 0,
    name
  for (const asset of assets) {
    const { size } = await stat(asset)
    assert(size < 25 * 1024 ** 2, asset + ' exceeds the Pages per-file limit')
    if (asset.endsWith('.js')) assert(size < 500000, asset + ' exceeds the JS budget')
    total += size
    if (size > largest) {
      largest = size
      name = asset
    }
  }
  console.log(`Pages: ${assets.length} files, ${total} bytes. Largest: ${name} (${largest} bytes)`)
  assert.equal((await readFile('public/_redirects', 'utf8')).trim(), '/* /index.html 200')
  assert.equal(
    (await readFile('dist/_redirects', 'utf8')).trim(),
    '/arena/* / 200',
    'Use the canonical SPA root on Cloudflare Pages',
  )
  const { runnerImport } = await import('vite')
  const {
    module: { createTerrain, fromPixels },
  } = await runnerImport('./src/scene/terrain/model.ts', { configFile: false })
  const dem = fromPixels(
    43,
    37,
    Uint8Array.from({ length: 43 * 37 }, (_, i) => (i * 79) % 256),
    1234.5,
    387,
    903.5,
  )
  const entry = assets.find((p) => p.startsWith('dist/assets/sim.worker-'))
  const worker = new Worker(new URL(import.meta.url), { workerData: pathToFileURL(entry).href })
  const request = async (data) => {
    const reply = once(worker, 'message', { signal: AbortSignal.timeout(10000) })
    worker.postMessage(data)
    const [msg] = await reply
    if (msg.type === 'ERROR') throw new Error(msg.message)
    return msg
  }
  try {
    for (const t of [createTerrain('valley'), createTerrain('city'), createTerrain('coast'), dem]) {
      const { grid, buildings, foliage } = t.source
      const points = new Map()
      const add = (x, z) => points.set([x, z].join('/'), { x, z })
      for (let i = 0; i <= 32; i++)
        for (let j = 0; j <= 32; j++) add((i / 32 - 0.5) * t.width, (j / 32 - 0.5) * t.depth)
      for (const b of buildings) {
        add(b.x, b.z)
        add(b.x - b.width / 2, b.z + b.depth / 2)
        add(b.x + b.width / 2 + 1e-6, b.z)
      }
      const nodes = Array.from(points.values(), (p, id) => ({ ...p, id, antennaHeightM: 2, alive: false }))
      const config = { protocol: 'LoRaP2P', seed: 42, nodes, terrain: grid, buildings, foliage }
      assert.equal((await request({ type: 'INIT', config })).type, 'READY')
      let maxError = 0
      for (const n of nodes) {
        const { snapshot } = await request({ type: 'ADVANCE', untilMs: 0, inspectId: n.id })
        assert.equal(snapshot.nodeId, n.id)
        maxError = Math.max(maxError, Math.abs(snapshot.elevationM - t.getElevation(n.x, n.z)))
      }
      assert.equal(maxError, 0, t.key)
      console.log(`${t.key}: ${nodes.length} samples, max |scene - Worker| = ${maxError} m`)
    }
  } finally {
    await worker.terminate()
  }
}
