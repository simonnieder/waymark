// Generates the PWA icons in src/client/public from the Waymark mark (the rail's dot-matrix
// logo), drawn on dark paper. Pure Node, no image deps:
//   node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from "node:fs"
import { deflateSync } from "node:zlib"

const OUT = new URL("../src/client/public/", import.meta.url)
const PAPER = [0x10, 0x12, 0x0f]
const INK = [0xec, 0xec, 0xea]

// The logo: the rail's 5x5 dot-matrix "Y" (LOGO in src/client/lib/dotmatrix.ts), one grid unit
// per dot pitch. Lit dots in ink, unlit dots faintly visible like the LED readouts.
const LOGO = ["10001", "01010", "00100", "00100", "00100"]
const OFF = 0.13
const DOTS = LOGO.flatMap((row, y) => [...row].map((c, x) => [x + 0.5, y + 0.5, c === "1" ? 1 : OFF]))
const R = 0.38

/**
 * size: output px. glyph: glyph box width as a fraction of size. radius: corner radius
 * of the paper as a fraction of size (0 = full bleed square, transparent outside otherwise).
 */
function render(size, { glyph, radius }) {
  const SS = 4
  const px = new Uint8Array(size * size * 4)
  const unit = (glyph * size) / 5 // 5 = glyph extent in grid units
  const ox = size / 2 - 2.5 * unit
  const oy = size / 2 - 2.5 * unit
  const rr = radius * size
  const inPaper = (x, y) => {
    if (rr <= 0) return true
    const cx = Math.min(Math.max(x, rr), size - rr)
    const cy = Math.min(Math.max(y, rr), size - rr)
    return (x - cx) ** 2 + (y - cy) ** 2 <= rr * rr
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let paper = 0
      let ink = 0
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const fx = x + (sx + 0.5) / SS
          const fy = y + (sy + 0.5) / SS
          if (!inPaper(fx, fy)) continue
          paper++
          const gx = (fx - ox) / unit
          const gy = (fy - oy) / unit
          let a = 0
          for (const [cx, cy, o] of DOTS) if ((gx - cx) ** 2 + (gy - cy) ** 2 <= R * R) a = Math.max(a, o)
          ink += a
        }
      const n = SS * SS
      const alpha = paper / n
      const t = paper ? ink / paper : 0
      const i = (y * size + x) * 4
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(PAPER[c] + (INK[c] - PAPER[c]) * t)
      px[i + 3] = Math.round(alpha * 255)
    }
  return png(size, size, px)
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
const crc32 = (buf) => {
  let c = -1
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, "ascii")
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}
/** A .ico holding PNG images (supported everywhere that matters). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let offset = head.length
  images.forEach(([size, data], i) => {
    const e = 6 + 16 * i
    head[e] = size >= 256 ? 0 : size
    head[e + 1] = size >= 256 ? 0 : size
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(data.length, e + 8)
    head.writeUInt32LE(offset, e + 12)
    offset += data.length
  })
  return Buffer.concat([head, ...images.map(([, d]) => d)])
}

mkdirSync(new URL("icons/", OUT), { recursive: true })
const write = (name, buf) => writeFileSync(new URL(name, OUT), buf)
const any = { glyph: 0.56, radius: 0.22 }
write("icons/icon-192.png", render(192, any))
write("icons/icon-512.png", render(512, any))
// Maskable: full bleed, glyph well inside the 80% safe circle.
write("icons/maskable-512.png", render(512, { glyph: 0.46, radius: 0 }))
// iOS rounds the corners itself; transparent pixels would turn black.
write("apple-touch-icon.png", render(180, { glyph: 0.54, radius: 0 }))
write("favicon.ico", ico([[16, render(16, { glyph: 0.8, radius: 0.22 })], [32, render(32, { glyph: 0.76, radius: 0.22 })], [48, render(48, { glyph: 0.7, radius: 0.22 })]]))
console.log("icons written to", OUT.pathname)
