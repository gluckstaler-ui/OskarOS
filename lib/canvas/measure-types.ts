// ============================================================================
// lib/canvas/measure-types.ts — what a page sends after it measured itself (public/__canvas__/measure.js).
//
// One file per page per job, written by POST /api/canvas/measure (lib/canvas/measure-jobs.ts) and read
// by the canvas worker (the working copy), the design-system worker (the system) and the exit compare.
// ============================================================================
import type { CapturedInteractions } from './interact/capture'
import type { WalkResult } from './walk'
import type { ExtractedDomData, PageSignalsRaw } from './ds-signals'

/** One width the window actually reached: its innerWidth, never the width asked for. */
export interface MeasuredWidth {
  innerWidth: number
  walk: WalkResult
  type: { h1: number; h2: number; body: number }
  /** what the page does at this width (lib/canvas/interact/capture.ts): its animations, hovers and clicks,
   *  each state walked; the canvas builds a prototype from it (WP-INTERACTIVE-PROTOTYPES) */
  interact?: CapturedInteractions
}

export interface PageMeasure {
  jobId: string
  index: number
  page: string // `index.html` (session path) or an app route (`/crm`)
  url: string
  title: string
  stamp?: string // lib/canvas/stamp.ts at the moment it was saved (none for an app route)
  measuredAt: string
  widths: MeasuredWidth[]
  desktop: ExtractedDomData // at the first (widest) width
  signals: PageSignalsRaw // at the first width
  loadedFonts: { family: string; weight: string; style: string; stretch: string }[] // document.fonts, status loaded
  /** CSS stacks the page draws with a font installed on the computer (no @font-face): the measuring tab
   *  names the family the browser uses; the server copies that family's files from its font folders */
  installedStacks: string[]
  /** stack → installed family (named by the measuring tab), and that family's faces (lib/canvas/system-fonts.ts) */
  installed?: Record<string, string>
  installedFaces?: Record<string, InstalledFace[]>
  fontsResolved?: boolean // the tab has handed the installed fonts over (or the page has none)
}

/** One face of an installed family, as its font file names it; the file is in <session>/figma/fonts/. */
export interface InstalledFace { family: string; style: string; fullName: string; postscript: string; sha: string }

/** What the browser is asked to measure (handed to the window that runs measure.js). */
export interface MeasureRequest {
  jobId: string
  sessionId: string
  pages: { page: string; url: string }[]
  widths: number[]
  label: string // what it is for, in Ralph's words ("Opening index.html on the canvas")
}

/** The width a page is measured at, once (Ralph, 10 Dec 2026: desktop only — a hidden frame of exactly this width). */
export const MEASURE_WIDTHS = [1440]
