import { readFile, writeFile } from 'node:fs/promises'

// Pages rejects the generic SPA rule because /index.html canonicalizes to /.
// Scope the emitted rule and proxy to the canonical root. The native
// Pages fallback handles other deep links without intercepting static assets.
const output = new URL('../dist/_redirects', import.meta.url)
if ((await readFile(output, 'utf8')).trim() === '/* /index.html 200') {
  await writeFile(output, '/arena/* / 200\n')
}
