/**
 * Looks (H, Nano Banana 3 plan, 17 Dec 2026): a look is a saved set of Camera Raw slider values — instant, free, the
 * same every time, on the full-size file, the photo's own pixels. The five tone presets that sent a photo to the image
 * model for 20 to 60 s (Edit › Vibrant, Brighten, Dramatic Contrast, Vintage Film, Color Grade) are these now, plus a
 * warm evening look; the values are Nano Banana 3's own answer in Ralph's study of 10 Dec
 * (public/proposals/nano-banana-3/proto-data.js `looks`). Camera Raw's window offers them, the image-op `camera-raw`
 * takes one by name (`look`), and so does the agents' image_camera_raw.
 */
import type { CameraRawSettings } from './camera-raw'

export interface Look {
  name: string
  /** What it does, in a few words (the window's tooltip, the agents' tool). */
  note: string
  /** The Edit preset it replaces, if any. */
  replaces?: string
  settings: Partial<CameraRawSettings>
}

export const LOOKS: Look[] = [
  { name: 'Vibrant', replaces: 'Vibrant', note: 'livelier colour, a little more contrast',
    settings: { saturation: 25, vibrance: 35, contrast: 10, highlights: -5, shadows: 5 } },
  { name: 'Brighten', replaces: 'Brighten', note: 'lighter, open shadows, highlights held',
    settings: { exposure: 0.85, shadows: 20, highlights: -10, whites: 10, contrast: -5 } },
  { name: 'Dramatic Contrast', replaces: 'Dramatic Contrast', note: 'deep shadows, bright highlights, more definition',
    settings: { contrast: 35, highlights: 15, shadows: -20, blacks: -15, clarity: 15 } },
  { name: 'Vintage Film', replaces: 'Vintage Film', note: 'warm, soft, lifted shadows, grain, a dark edge',
    settings: { temperature: 12, tint: 5, exposure: 0.2, contrast: -15, shadows: 25, highlights: -15, grainAmount: 30, vignetteAmount: -15 } },
  { name: 'Golden Hour Warmth', note: 'the warmth of an evening, without new light (Edit › Golden Hour relights)',
    settings: { temperature: 22, tint: 8, exposure: 0.4, shadows: 15, highlights: -5, saturation: 10 } },
  { name: 'Color Grade', replaces: 'Color Grade', note: 'teal shadows, amber highlights',
    settings: { temperature: 8, tint: -2, contrast: 10, blacks: -5, gradeShadows: { hue: 210, sat: 15, lum: 0 }, gradeHighlights: { hue: 35, sat: 20, lum: 0 } } },
]

export const lookByName = (name: string): Look | undefined => {
  const k = name.trim().toLowerCase()
  return LOOKS.find((l) => l.name.toLowerCase() === k || l.name.toLowerCase().startsWith(k))
}
