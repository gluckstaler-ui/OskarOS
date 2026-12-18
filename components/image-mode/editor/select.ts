/** The page's end of the selection worker (craft/image-select: PhotoCraft's Object Selection and Quick Selection). */
import { contour } from './geometry'

export type Lines = [number, number][][]
/** A selection in the picture: its box and its outline, all 0–1 of the picture. */
export interface Shape { x: number; y: number; w: number; h: number; lines: Lines }
/** A thing cut out along its outline, full size, with its box 0–1. */
export interface Cutout { x: number; y: number; w: number; h: number; bmp: ImageBitmap }
interface Told { id: number; error?: string; none?: true; x: number; y: number; w: number; h: number; sw: number; sh: number; small: Uint8Array; bmp: ImageBitmap; blob: Blob }

export class Selector {
  private worker: Promise<Worker> | null = null
  private waiting = new Map<number, { ok: (t: Told) => void; bad: (e: Error) => void }>()
  private n = 0

  private start(): Promise<Worker> {
    return (this.worker ??= fetch('/__craft_image_select__/VERSION', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error('the selection module is missing (craft/build.sh image-select)'); return r.text() }).then((v) => {
      const w = new Worker(`/__craft_image_select__/worker.js?v=${v.trim()}`, { type: 'module' })
      w.onmessage = (e: MessageEvent<Told>) => { const j = this.waiting.get(e.data.id); this.waiting.delete(e.data.id); if (e.data.error) j?.bad(new Error(e.data.error)); else j?.ok(e.data) }
      w.onerror = (e) => { for (const j of this.waiting.values()) j.bad(new Error(e.message || 'the selection module stopped')); this.waiting.clear() }
      return w
    }))
  }
  private async ask(m: Record<string, unknown>): Promise<Told> {
    const w = await this.start(), id = ++this.n
    return new Promise((ok, bad) => { this.waiting.set(id, { ok, bad }); w.postMessage({ ...m, id }) })
  }
  private shape(t: Told): Shape | null {
    if (t.none) return null
    return { x: t.x, y: t.y, w: t.w, h: t.h, lines: contour(t.small, t.sw, t.sh, 128).map((l) => l.map(([x, y]) => [t.x + x * t.w, t.y + y * t.h])) }
  }
  /** The thing in a box, about where `line` is; kept under `name` for `lift` and `begin`. */
  object = async (url: string, name: string, box: number[], line: [number, number][]) => this.shape(await this.ask({ do: 'object', key: url, url, name, box, line }))
  /** A selection by hand, from nothing or from a thing found before. */
  begin = async (url: string, name?: string) => this.shape(await this.ask({ do: 'start', key: url, url, name }))
  brush = async (url: string, points: [number, number][], size: number, less: boolean) => this.shape(await this.ask({ do: 'brush', key: url, url, points, size, less }))
  lasso = async (url: string, points: [number, number][], less: boolean) => this.shape(await this.ask({ do: 'lasso', key: url, url, points, less }))
  lift = async (url: string, name?: string): Promise<Cutout | null> => { const t = await this.ask({ do: 'lift', key: url, url, name }); return t.none ? null : t }
  /** A small picture of a thing for the list, as an address. */
  thumb = async (url: string, box: number[], name?: string): Promise<string> => URL.createObjectURL((await this.ask({ do: 'thumb', key: url, url, box, name })).blob)
  stop() { this.worker?.then((w) => w.terminate()).catch(() => {}); this.worker = null; this.waiting.clear() }
}
