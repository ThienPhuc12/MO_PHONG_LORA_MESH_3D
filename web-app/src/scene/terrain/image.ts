import { fromPixels } from './model'

export async function readDEM(file: File, widthM: number, maxM: number) {
  const bitmap = await createImageBitmap(file)
  try {
    const ratio = Math.min(1, 384 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    const w = (canvas.width = Math.max(2, Math.round(bitmap.width * ratio)))
    const h = (canvas.height = Math.max(2, Math.round(bitmap.height * ratio)))
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0, w, h)
    const pixels = ctx.getImageData(0, 0, w, h).data
    const gray = new Uint8Array(w * h)
    for (let i = 0; i < gray.length; i++)
      gray[i] = Math.round(
        pixels[4 * i]! * 0.2126 + pixels[4 * i + 1]! * 0.7152 + pixels[4 * i + 2]! * 0.0722,
      )
    return fromPixels(w, h, gray, widthM, maxM, (widthM * bitmap.height) / bitmap.width)
  } finally {
    bitmap.close()
  }
}
