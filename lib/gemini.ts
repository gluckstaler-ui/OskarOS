import { Agent } from 'undici'
import { VERTEX_KEY_FILE, vertexAccount, vertexHeaders } from '@/lib/vertex'

// Gemini model endpoint - Nano Banana 3 (2026-12-08): native RGBA transparency, prompt-driven
// raster layer decomposition (3-6 aligned RGBA plates), editable layered SVG (SVG_LAYERING),
// direct generative upscaling up to 8K (UPSCALE), hard binary masks (BASE_IMAGE + MASK),
// and configurable thinkingLevel (MINIMAL / MEDIUM / HIGH).
// OSKAR_IMAGE_MODEL overrides it (e.g. gemini-nano-banana-2.1 for rollback).
export const IMAGE_MODEL = process.env.OSKAR_IMAGE_MODEL || 'gemini-nano-banana-3';
// Text-only calls (chat, analyzeImage, describeGeneratedImage) use a text model:
// 3 s instead of 15-25 s on the image model (Vertex test 2026-10-22). OSKAR_TEXT_MODEL overrides.
const TEXT_MODEL = process.env.OSKAR_TEXT_MODEL || 'gemini-3.8-flash';

/**
 * Vertex AI (Agent Platform), 2026-10-22: every call in this file goes to Vertex on the service-account key's
 * Cloud project (billed to its billing account and credits). Gemini runs only through Vertex, never through the
 * AI Studio key (Ralph 2026-10-26); without the key file the calls fail with the setup hint.
 * The key and its project come from lib/vertex.ts (shared with video, lib/omni.ts).
 * Setup and the tested request rules: docs/ops/vertex-setup.md.
 */
const VERTEX_LOCATION = 'global'
// A 429 on Vertex here means this project asked for more Nano Banana 3 pictures than it gets: measured 21 Dec 2026, one
// at a time it got a picture every 8–9 s for a while (4 in 35 s), then a few a minute (4 in 3 min); three at once, one
// got through and the other two were refused for 45 s. So ONE image call at a time, and a step asks for all it needs
// in one call (takeApart: six things and their ground in one answer). A refusal takes 0.1 s and costs nothing; it is
// asked again every 3–6 s for up to 3 minutes.
const VERTEX_BUSY_BUDGET_MS = 180_000
/** Nano Banana 3 refused for this long: the same picture is asked for on Google's priority lane (Priority PayGo), at
 *  1.8 times the price ($0.09 instead of $0.05 for 2K, $0.20 instead of $0.11 for 4K). Ralph, 18 Dec 2026: yes, after
 *  30 seconds of refusal. Every picture waits its own 30 s on the normal lane first. Only Nano Banana 3: the text model
 *  and the fallback model stay on the normal lane. A refusal costs nothing on either lane. */
const PRIORITY_AFTER_MS = 30_000
const PRIORITY_LANE = { 'X-Vertex-AI-LLM-Shared-Request-Type': 'priority' }
const IMAGE_CALLS_AT_ONCE = 1
/** Six layers in one answer took 4 min (21 Dec 2026): Node's fetch gives up on an answer after 5. */
const LONG_ANSWERS = new Agent({ headersTimeout: 900_000, bodyTimeout: 900_000 })
/** The model a plain picture is made with when Nano Banana 3 stays busy: the one Oskar used before (A, 17 Dec 2026).
 *  What only Nano Banana 3 does (clear background, layers, vector, upscale, a mask, 8K) never falls back. */
export const FALLBACK_IMAGE_MODEL = process.env.OSKAR_IMAGE_FALLBACK_MODEL || 'gemini-nano-banana-2.1'

/** Image calls in flight, across every route bundle of this server process. */
const imageGate: { active: number; waiting: (() => void)[]; refused?: number; priority?: boolean } =
  ((globalThis as any).__oskarImageGate ??= { active: 0, waiting: [] })
/** How often Google has answered "busy" in a row, and whether the priority lane is being asked: the editor says so
 *  instead of only waiting. */
export const imageBusy = () => ({ refused: imageGate.refused || 0, priority: !!imageGate.refused && !!imageGate.priority })
async function inImageSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (imageGate.active < IMAGE_CALLS_AT_ONCE) imageGate.active++
  else await new Promise<void>((r) => imageGate.waiting.push(r)) // the slot is handed over, never re-counted
  try {
    return await fn()
  } finally {
    const next = imageGate.waiting.shift()
    if (next) next()
    else imageGate.active--
  }
}

let vertexModelsUrl: string | null | undefined

/** Base URL of the Vertex models, or null when there is no Vertex key. */
function vertex(): string | null {
  if (vertexModelsUrl !== undefined) return vertexModelsUrl
  const account = vertexAccount()
  if (!account) {
    vertexModelsUrl = null
    console.warn(`[gemini] no Vertex key at ${VERTEX_KEY_FILE}: Gemini calls fail (setup: docs/ops/vertex-setup.md)`)
    return null
  }
  vertexModelsUrl = `https://aiplatform.googleapis.com/v1/projects/${account.projectId}/locations/${VERTEX_LOCATION}/publishers/google/models`
  console.log(`[gemini] route: Vertex AI, project ${account.projectId}, ${VERTEX_LOCATION}, images ${IMAGE_MODEL}, text ${TEXT_MODEL}`)
  return vertexModelsUrl
}

/**
 * Every adjustable safety filter set to OFF (the most permissive threshold;
 * BLOCK_NONE still rates content, OFF skips the filter). Active categories per
 * the generateContent reference, 2026-10-22. HARM_CATEGORY_CIVIC_INTEGRITY is
 * deprecated and left out; unset categories default to OFF on Gemini 2.5+.
 * Not adjustable by any setting: child-safety and recitation protections,
 * which surface as PROHIBITED_CONTENT / IMAGE_PROHIBITED_CONTENT / IMAGE_RECITATION.
 * (personGeneration exists only on Vertex AI; the Gemini API rejects the field.)
 */
export const SAFETY_OFF = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_JAILBREAK', threshold: 'OFF' },
]

/**
 * Block reasons no retry can fix (non-adjustable filters or a blocked prompt).
 * IMAGE_SAFETY, IMAGE_OTHER and NO_IMAGE are left to the retry loops: the
 * image-output check is probabilistic and often passes on the next attempt.
 */
function hardBlockReason(data: any): string | null {
  const promptBlock = data?.promptFeedback?.blockReason
  if (promptBlock) return `prompt blocked: ${promptBlock}`
  const finish = data?.candidates?.[0]?.finishReason
  if (finish === 'SAFETY' || finish === 'PROHIBITED_CONTENT' || finish === 'IMAGE_PROHIBITED_CONTENT' ||
      finish === 'BLOCKLIST' || finish === 'SPII') return `blocked: ${finish}`
  if (finish === 'RECITATION' || finish === 'IMAGE_RECITATION') return `recitation/copyright filter: ${finish}`
  return null
}

/** Prepay balance exhausted → every key on the billing account answers 402. Not retryable. */
function paymentRequiredError(status: number): Error | null {
  if (status !== 402) return null
  return new Error(
    'Google image credit used up (HTTP 402 Payment Required). The Gemini API prepay balance of the ' +
    'billing account behind GOOGLE_API_KEY is empty — top up or enable auto-reload at https://aistudio.google.com/billing'
  )
}

/** Vertex has four image-output categories the Gemini API doesn't know; all OFF as well. */
const VERTEX_IMAGE_SAFETY_OFF = [
  { category: 'HARM_CATEGORY_IMAGE_HATE', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_IMAGE_DANGEROUS_CONTENT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_IMAGE_HARASSMENT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_IMAGE_SEXUALLY_EXPLICIT', threshold: 'OFF' },
]

/**
 * The same request, in the shape Vertex accepts (each rule tested against
 * gemini-nano-banana-2.1 on 2026-10-22):
 * - every content needs a role, otherwise 400 "Please use a valid role";
 * - responseModalities ['TEXT'] alone is rejected (400 invalid argument); text is the default;
 * - thoughts are returned by default, including a draft image before the final one → off;
 * - people incl. children and prominent people allowed (only Vertex has these fields).
 */
function toVertexBody(body: any): any {
  const existingThinking = body.generationConfig?.thinkingConfig
  const generationConfig: any = {
    ...body.generationConfig,
    thinkingConfig: { includeThoughts: false, ...(existingThinking || {}) },
  }
  const modalities = generationConfig.responseModalities
  if (modalities?.length === 1 && modalities[0] === 'TEXT') delete generationConfig.responseModalities
  if (generationConfig.imageConfig) {
    // UPSCALE is image-only without personGeneration overrides; other tasks allow people/prominent figures.
    const isUpscale = generationConfig.imageConfig.task === 'UPSCALE'
    generationConfig.imageConfig = isUpscale
      ? { ...generationConfig.imageConfig }
      : {
          ...generationConfig.imageConfig,
          personGeneration: 'ALLOW_ALL',
          prominentPeople: 'ALLOW_PROMINENT_PEOPLE',
        }
  }
  return {
    ...body,
    contents: body.contents.map((c: any) => ({ role: 'user', ...c })),
    generationConfig,
    safetySettings: [...(body.safetySettings || []), ...VERTEX_IMAGE_SAFETY_OFF],
  }
}

/** POST a generateContent body to Vertex. Image calls wait for one of the two slots; a busy answer (429) is waited
 *  out for up to 3 minutes, from 30 s on the priority lane (Nano Banana 3), and the last one is returned when it stays
 *  busy. */
async function postGenerateContent(body: any, model: string = IMAGE_MODEL): Promise<Response> {
  const modelsUrl = vertex()
  if (!modelsUrl) throw new Error(`Vertex key not found at ${VERTEX_KEY_FILE} (setup: docs/ops/vertex-setup.md)`)
  const payload = JSON.stringify(toVertexBody(body))
  const send = async () => {
    const t0 = Date.now()
    let refusedSince = 0, lost = 0
    for (let attempt = 1; ; attempt++) {
      const priority = model === IMAGE_MODEL && refusedSince > 0 && Date.now() - refusedSince >= PRIORITY_AFTER_MS
      const began = Date.now()
      let response: Response
      try {
        response = await fetch(`${modelsUrl}/${model}:generateContent`, {
          method: 'POST',
          headers: { ...(await vertexHeaders()), ...(priority ? PRIORITY_LANE : {}) },
          body: payload,
          dispatcher: LONG_ANSWERS,
        } as RequestInit)
      } catch (e) {
        // the connection broke: asked again, twice at most, and not after a wait that was as long as a whole answer
        if (++lost > 2 || Date.now() - began > 200_000) throw new Error(`The connection to Google broke (${(e as Error).message}). Nothing was made. Try again.`)
        console.warn(`[gemini] ${model}: the connection broke after ${Math.round((Date.now() - began) / 1000)} s (${(e as { cause?: Error }).cause?.message || (e as Error).message}), asking again`)
        await new Promise(r => setTimeout(r, 1500 * lost))
        continue
      }
      if (response.status === 429) refusedSince ||= Date.now()
      const wait = (attempt === 1 ? 2000 : 4500) * (0.7 + Math.random() * 0.6)
      if (model !== TEXT_MODEL) {
        imageGate.refused = response.status === 429 ? (imageGate.refused || 0) + 1 : 0
        imageGate.priority = priority
      }
      if (priority && response.ok) console.log(`[gemini] ${model} answered, asked on the priority lane, ${Math.round((Date.now() - t0) / 1000)} s after the first try (billed as the "lane" line says)`)
      if (response.status !== 429 || Date.now() - t0 + wait > VERTEX_BUSY_BUDGET_MS) return response
      console.warn(`[gemini] ${model} busy (429, attempt ${attempt}${priority ? ', priority lane' : ''}), waiting ${(wait / 1000).toFixed(1)} s...`)
      await new Promise(r => setTimeout(r, wait))
    }
  }
  return model === TEXT_MODEL ? send() : inImageSlot(send)
}

/** The raw request for callers that read the answer themselves (lib/nb3-actions.ts streams an 8K upscale to disk):
 *  the same slot gate and busy wait as every image call. */
export function generateContentRaw(body: any, model: string = IMAGE_MODEL): Promise<Response> {
  return postGenerateContent(body, model)
}

/** The aspect ratios Gemini accepts (for callers that fit a picture to one). */
export function acceptedAspectRatios(): string[] {
  return [...VALID_GEMINI_ASPECT_RATIOS]
}

/** The answer parts of the first candidate, without thought parts (draft images, thinking text). */
function answerParts(data: any): any[] {
  return (data?.candidates?.[0]?.content?.parts || []).filter((p: any) => !p.thought)
}

/**
 * Check if Gemini API is configured
 */
export function isGeminiConfigured(): boolean {
  return !!vertex()
}

/**
 * Throw helpful error if API key missing
 */
function requireApiKey() {
  if (!isGeminiConfigured()) {
    throw new Error(
      `No Vertex key at ${VERTEX_KEY_FILE}. Setup: docs/ops/vertex-setup.md`
    )
  }
}

export type ImageSize = '1K' | '2K' | '4K' | '8K';
export type ImageBackground = 'auto' | 'opaque' | 'transparent';
export type ImageTask = 'generate' | 'upscale' | 'layer-decomposition' | 'svg-layering';
export type ThinkingLevel = 'MINIMAL' | 'MEDIUM' | 'HIGH';
export type AspectRatio = '1:1' | '2:3' | '3:2' | '3:4' | '4:3' | '4:5' | '5:4' | '9:16' | '16:9' | '21:9';

export interface GeminiOutputPart {
  dataUrl: string;
  mimeType: string;
  ext: 'png' | 'jpg' | 'webp' | 'svg';
  role: 'composite' | 'layer' | 'svg';
}

export function extFromMime(mimeType: string | undefined): 'png' | 'jpg' | 'webp' | 'svg' {
  const m = (mimeType || '').toLowerCase();
  if (m.includes('svg')) return 'svg';
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  return 'jpg';
}

function sniffDataUrl(input: string): { mimeType: string; data: string } {
  // Only the head is matched: a regex over the whole string overflows the stack on a
  // reference of a few MB (a 2K picture as base64 is about 5 MB).
  const head = input.slice(0, 128).match(/^data:([^;,]+);base64,/i);
  if (head) return { mimeType: head[1].toLowerCase(), data: input.slice(head[0].length) };
  return { mimeType: 'image/png', data: input };
}

function extractOutputParts(answer: any[], task?: ImageTask): {
  imageUrl: string | null;
  outputs: GeminiOutputPart[];
  geminiText?: string;
} {
  const outputs: GeminiOutputPart[] = [];
  let geminiText: string | undefined;

  for (const part of answer) {
    if (part.inlineData?.data) {
      const mimeType = String(part.inlineData.mimeType || 'image/png');
      const ext = extFromMime(mimeType);
      const dataUrl = `data:${mimeType};base64,${part.inlineData.data}`;
      const role: GeminiOutputPart['role'] =
        ext === 'svg'
          ? 'svg'
          : task === 'layer-decomposition'
            ? 'layer'
            : 'composite';
      outputs.push({ dataUrl, mimeType, ext, role });
    }
    if (part.text && !geminiText) {
      geminiText = part.text;
    }
  }

  // Primary preview URL prefers a raster composite (PNG/JPG) so <img> previews always render even for SVG_LAYERING.
  const primaryRaster = outputs.find((o) => o.ext !== 'svg') || outputs[0] || null;
  return { imageUrl: primaryRaster ? primaryRaster.dataUrl : null, outputs, geminiText };
}

/**
 * Aspect ratios the Gemini image API will accept. Kept in sync with the
 * error the API throws ("aspect_ratio must be one of ..."). The app's own
 * `AspectRatio` type is a subset of this — but upstream callers (CD
 * proposals parsed from IMAGES.md, chat-stream regex-parsed prompts) type
 * as raw strings, so an invalid value can slip through. Anything not in
 * this set gets dropped just before the API call (Gemini then picks its
 * own default — effectively "auto"). This stops one bad prompt from
 * killing the whole generation pipeline.
 */
const VALID_GEMINI_ASPECT_RATIOS = new Set<string>([
  '1:1', '1:4', '1:8', '2:3', '3:2', '3:4',
  '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9',
])

/**
 * Returns the aspect ratio unchanged if Gemini accepts it, otherwise
 * returns undefined (caller should omit the field → Gemini uses default).
 * Warns once per invalid value to make future debugging cheap.
 */
function sanitizeAspectRatio(ar: string | undefined | null): string | undefined {
  if (!ar) return undefined
  if (VALID_GEMINI_ASPECT_RATIOS.has(ar)) return ar
  console.warn(
    `[gemini] Dropping invalid aspect_ratio "${ar}" — not in Gemini's allowed set. ` +
    `Valid: ${[...VALID_GEMINI_ASPECT_RATIOS].join(', ')}. Falling back to API default.`
  )
  return undefined
}

export interface ImageGenerationRequest {
  prompt: string;
  referenceImages?: string[]; // base64 or data URL encoded images
  style?: 'photorealistic' | 'illustration' | 'vintage' | 'editorial';
  imageSize?: ImageSize; // defaults to '1K'
  aspectRatio?: AspectRatio; // defaults to '1:1'
  background?: ImageBackground;
  task?: ImageTask;
  thinkingLevel?: ThinkingLevel;
  /** Edit inside a mask (data URL of a black-and-white PNG, white = may change); referenceImages[0] is the picture. */
  maskImage?: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
}

export async function chat(
  messages: ChatMessage[],
  systemPrompt: string
): Promise<string> {
  requireApiKey()

  // Build conversation history
  const contents: any[] = [];

  // Add system prompt as first user message (Gemini doesn't have system role)
  contents.push({
    role: 'user',
    parts: [{ text: `System Instructions:\n${systemPrompt}\n\nPlease acknowledge and begin.` }]
  });
  contents.push({
    role: 'model',
    parts: [{ text: 'Understood. I am the Creative Director for OskarOS. I will help discover your brand and create compelling booking pages. Let me begin.' }]
  });

  // Add conversation messages
  for (const msg of messages) {
    const parts: any[] = [];

    // Add images if present
    if (msg.images && msg.images.length > 0) {
      for (const img of msg.images) {
        parts.push({
          inline_data: {
            mime_type: 'image/jpeg',
            data: img.replace(/^data:image\/\w+;base64,/, '')
          }
        });
      }
    }

    // Add text
    if (msg.content) {
      parts.push({ text: msg.content });
    }

    contents.push({
      role: msg.role === 'user' ? 'user' : 'model',
      parts
    });
  }

  const response = await postGenerateContent({
    contents,
    generationConfig: {
      temperature: 0.9,
      maxOutputTokens: 8192,
    },
    safetySettings: SAFETY_OFF
  }, TEXT_MODEL);

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Gemini Chat API error: ${error}`);
  }

  const data = await response.json();

  // Extract text from response
  for (const part of answerParts(data)) {
    if (part.text) {
      return part.text;
    }
  }

  throw new Error('No text in Gemini response');
}

const TASK_2_SELF_DESCRIBE = `\n\nAfter completing the image, provide a grounded visual description (~100 words) of your actual output. Describe what you see in the final image — not what was requested, but what you produced. Include: subject matter, composition, lighting, dominant colors, mood, and any specific details that distinguish this image.`

export interface GeminiImageResult {
  imageUrl: string;
  outputs: GeminiOutputPart[];
  geminiText?: string;
  /** The model that made it: IMAGE_MODEL, or FALLBACK_IMAGE_MODEL when Nano Banana 3 stayed busy. */
  model: string;
  /** Set when the picture was made with the fallback model: what the person should know. */
  notice?: string;
}

export async function generateImage(request: ImageGenerationRequest): Promise<GeminiImageResult> {
  const sourceImages = (request.referenceImages || []).map((img) => sniffDataUrl(img));
  return callGemini({
    prompt: request.prompt,
    sourceImages: sourceImages.length > 0 ? sourceImages : undefined,
    aspectRatio: request.aspectRatio,
    imageSize: request.imageSize,
    style: request.style,
    background: request.background,
    task: request.task,
    thinkingLevel: request.thinkingLevel,
    maskImage: request.maskImage ? sniffDataUrl(request.maskImage) : undefined,
  });
}

// Image analysis result interface
export interface ImageAnalysisResult {
  elements: string[]
  description: string
  suggestedExtractions: string[]
  category?: string
  usefulness?: string
  colors?: string[]
}

// Edit request interface with multiple sources
export interface ImageEditRequest {
  sourceImages: string[]          // base64 encoded source images
  sourceFilenames?: string[]      // original filenames for labeling (image_0 = first, etc.)
  instruction: string             // What to do
  imageSize?: ImageSize
  aspectRatio?: AspectRatio
}

export interface CallGeminiRequest {
  prompt: string
  sourceImages?: { data: string; mimeType: string }[]
  sourceFilenames?: string[]
  /** Optional binary PNG mask (white = edit, black = lock). Automatically tags sourceImages[0] as BASE_IMAGE and mask as MASK. */
  maskImage?: { data: string; mimeType: string }
  aspectRatio?: string
  imageSize?: ImageSize
  style?: string
  background?: ImageBackground
  task?: ImageTask
  thinkingLevel?: ThinkingLevel
  /** A mask edit of a picture over 2048 px a side is cut out, edited and laid back at full size (J, lib/nb3-actions.ts
   *  editInPlace); false = send it as given (fitted to 2048) — editInPlace's own call. */
  inPlace?: boolean
}

const DEFAULT_DECOMPOSE_PROMPT =
  'Decompose this image into separate full-canvas raster layers in back-to-front order: ' +
  'first return one opaque inpainted background plate with all foreground subjects, graphics, and text cleanly removed, ' +
  'then return each distinct foreground subject, prop/graphic group, and text overlay as its own separate image with a transparent background, ' +
  'preserving exact canvas alignment.'

/** A mask edit's picture and mask at most 2048 px a side, the same size (Vertex refuses larger mask edits). */
const MASK_EDIT_MAX = 2048
async function fitMaskEdit(base: { data: string; mimeType: string }, mask: { data: string; mimeType: string }) {
  const sharp = (await import('sharp')).default
  const b = Buffer.from(base.data, 'base64')
  const meta = await sharp(b).metadata()
  const w = meta.width || 0, h = meta.height || 0
  const scale = Math.min(1, MASK_EDIT_MAX / Math.max(w, h, 1))
  const W = Math.round(w * scale), H = Math.round(h * scale)
  const m = await sharp(Buffer.from(mask.data, 'base64')).resize(W, H, { fit: 'fill' }).greyscale().png().toBuffer()
  const fittedBase = scale < 1 ? await sharp(b).resize(W, H).png().toBuffer() : null
  return {
    base: fittedBase ? { data: fittedBase.toString('base64'), mimeType: 'image/png' } : base,
    mask: { data: m.toString('base64'), mimeType: 'image/png' },
  }
}

export async function callGemini(request: CallGeminiRequest): Promise<GeminiImageResult> {
  requireApiKey()

  const task: ImageTask = request.task || 'generate'
  const hasSourceImages = Boolean(request.sourceImages && request.sourceImages.length > 0)
  const hasMask = Boolean(request.maskImage && hasSourceImages)
  if (hasMask && request.inPlace !== false && task === 'generate') {
    const sharp = (await import('sharp')).default
    const meta = await sharp(Buffer.from(request.sourceImages![0].data, 'base64')).metadata()
    if (Math.max(meta.width || 0, meta.height || 0) > MASK_EDIT_MAX) {
      const { editInPlace } = await import('./nb3-actions')
      return editInPlace(request)
    }
  }
  const parts: any[] = []

  const generationConfig: any = {
    responseModalities:
      task === 'upscale' || task === 'layer-decomposition' ? ['IMAGE'] : ['TEXT', 'IMAGE'],
    imageConfig: {},
  }

  if (task === 'upscale') {
    // Verified live against Vertex AI gemini-nano-banana-3 (2026-12-10):
    // UPSCALE requires image-only parts (no text part), responseModalities=['IMAGE'], and thinkingLevel='MINIMAL' (0 thinking tokens).
    if (!hasSourceImages) throw new Error('Upscale requires a source image')
    const base = request.sourceImages![0]
    parts.push({ inlineData: { mimeType: base.mimeType, data: base.data } })
    generationConfig.thinkingConfig = { includeThoughts: false, thinkingLevel: 'MINIMAL' }
    generationConfig.imageConfig.task = 'UPSCALE'
    generationConfig.imageConfig.imageSize = request.imageSize && request.imageSize !== '1K' ? request.imageSize : '4K'
  } else {
    // Build prompt text
    let fullPrompt = request.prompt?.trim() || ''
    if (task === 'layer-decomposition') {
      fullPrompt = fullPrompt ? `${DEFAULT_DECOMPOSE_PROMPT}\n\nAdditional guidance: ${fullPrompt}` : DEFAULT_DECOMPOSE_PROMPT
    } else if (!hasSourceImages && request.style && task !== 'svg-layering') {
      const styleGuides: Record<string, string> = {
        photorealistic: 'Create a photorealistic image with professional lighting and composition.',
        illustration: 'Create in a clean illustration style with bold colors.',
        vintage: 'Create in a vintage naturalist illustration style, like an old encyclopedia.',
        editorial: 'Create in an editorial photography style, magazine-quality.'
      }
      if (styleGuides[request.style]) {
        fullPrompt = `${styleGuides[request.style]} ${fullPrompt}`
      }
    }

    if (hasSourceImages && request.sourceFilenames && request.sourceFilenames.length > 1) {
      fullPrompt = `Source images (in order): ${request.sourceFilenames.join(', ')}.\n\n${fullPrompt}`
    }

    if (hasMask) {
      // Base image + binary mask tagged with Vertex ImageMetadata referenceType before prompt. Vertex takes a mask
      // edit's picture at most 2048 px a side (study, 10 Dec 2026): a larger one went through editInPlace above (J);
      // here only its crop, fitted to 2048 if the masked area itself is that large.
      const fitted = await fitMaskEdit(request.sourceImages![0], request.maskImage!)
      request = { ...request, sourceImages: [fitted.base, ...request.sourceImages!.slice(1)], maskImage: fitted.mask }
      const base = request.sourceImages![0]
      parts.push({
        inlineData: { mimeType: base.mimeType, data: base.data },
        imageMetadata: { referenceType: 'BASE_IMAGE' },
      })
      parts.push({
        inlineData: { mimeType: request.maskImage!.mimeType, data: request.maskImage!.data },
        imageMetadata: { referenceType: 'MASK' },
      })
      for (const extra of request.sourceImages!.slice(1)) {
        parts.push({ inlineData: { mimeType: extra.mimeType, data: extra.data } })
      }
      parts.push({ text: `${fullPrompt}${TASK_2_SELF_DESCRIBE}` })
    } else {
      const prefix = hasSourceImages || task === 'layer-decomposition' ? '' : 'Generate an image: '
      const suffix = task === 'layer-decomposition' || task === 'svg-layering' ? '' : TASK_2_SELF_DESCRIBE
      parts.push({ text: `${prefix}${fullPrompt}${suffix}` })
      if (hasSourceImages) {
        for (const img of request.sourceImages!) {
          parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } })
        }
      }
    }

    // Aspect ratio & size
    const sanitizedAR = sanitizeAspectRatio(request.aspectRatio)
    if (sanitizedAR && task !== 'layer-decomposition') {
      generationConfig.imageConfig.aspectRatio = sanitizedAR
    }
    if (request.imageSize) {
      generationConfig.imageConfig.imageSize = request.imageSize
    }
    // Background control (must stay unset/auto on layer-decomposition so layer 0 is an opaque inpainted plate)
    if (request.background && request.background !== 'auto' && task !== 'layer-decomposition') {
      generationConfig.imageConfig.background = request.background
    }
    if (task === 'svg-layering') {
      generationConfig.imageConfig.task = 'SVG_LAYERING'
    }

    const effectiveThinking: ThinkingLevel | undefined =
      request.thinkingLevel ||
      (task === 'layer-decomposition' || task === 'svg-layering' ? 'HIGH' : undefined)
    if (effectiveThinking) {
      generationConfig.thinkingConfig = { includeThoughts: false, thinkingLevel: effectiveThinking }
    }
  }

  const MAX_RETRIES = 3
  let lastTextResponse = ''
  const label = task !== 'generate' ? task : hasSourceImages ? 'edit' : 'generate'

  // what only Nano Banana 3 does never goes to the old model
  const plain = task === 'generate' && !hasMask && (!request.background || request.background !== 'transparent') && request.imageSize !== '8K'
  let model = IMAGE_MODEL
  let notice: string | undefined

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const asked = Date.now()
    const busyFor = () => `${Math.round((Date.now() - asked) / 1000)} s`
    let response = await postGenerateContent({
      contents: [{ parts }],
      generationConfig,
      safetySettings: SAFETY_OFF,
    }, model)

    if (response.status === 429) {
      if (!plain || model === FALLBACK_IMAGE_MODEL) {
        throw new Error(`Google's ${model} stayed busy for ${busyFor()} (HTTP 429)${plain ? '' : ', and this needs Nano Banana 3'}. Nothing was made or charged; try again in a minute.`)
      }
      // a plain picture: the model Oskar used before, without Nano Banana 3's own settings
      console.warn(`[Gemini ${label}] ${IMAGE_MODEL} stayed busy for ${busyFor()} — making it with ${FALLBACK_IMAGE_MODEL}`)
      model = FALLBACK_IMAGE_MODEL
      notice = `Nano Banana 3 was busy, so this picture was made with ${FALLBACK_IMAGE_MODEL}.`
      const { thinkingConfig: _thinking, ...older } = generationConfig
      const { background: _bg, task: _task, imageOutputOptions: _out, ...imageConfig } = older.imageConfig || {}
      response = await postGenerateContent({ contents: [{ parts }], generationConfig: { ...older, imageConfig }, safetySettings: SAFETY_OFF }, model)
      if (response.status === 429) throw new Error(`Google's image models stayed busy for ${busyFor()} (${IMAGE_MODEL}, then ${FALLBACK_IMAGE_MODEL}, HTTP 429). Nothing was made or charged; try again in a minute.`)
    }

    if (!response.ok) {
      const paymentError = paymentRequiredError(response.status)
      if (paymentError) throw paymentError
      const error = await response.text()
      if (attempt < MAX_RETRIES) {
        console.warn(`[Gemini ${label}] API error attempt ${attempt}/${MAX_RETRIES}: ${error.slice(0, 200)}`)
        await new Promise(r => setTimeout(r, 1000 * attempt))
        continue
      }
      throw new Error(`Gemini ${label} API error after ${MAX_RETRIES} attempts: ${error.slice(0, 300)}`)
    }

    const data = await response.json()
    // what is billed: ON_DEMAND_PRIORITY at 1.8x; ON_DEMAND, also when Google had no room on the priority lane, at the normal price
    console.log(`[Gemini ${label}] ${model}, lane ${data.usageMetadata?.trafficType || 'not named'}`)
    const candidate = data.candidates?.[0]
    const answer = answerParts(data)

    // Diagnostic: log exactly what Gemini returned when no image
    if (!answer.some((p: any) => p.inlineData?.data)) {
      console.warn(`[Gemini ${label}] attempt ${attempt}/${MAX_RETRIES} — no image. finishReason=${candidate?.finishReason || 'none'}, parts=${candidate?.content?.parts?.length || 0}, promptFeedback=${JSON.stringify(data.promptFeedback || null)}, safetyRatings=${JSON.stringify(candidate?.safetyRatings?.map((r: any) => `${r.category}:${r.probability}`) || [])}`)
    }

    const blockReason = hardBlockReason(data)
    if (blockReason) {
      throw new Error(`Gemini blocked image ${label} (${blockReason}; ratings: ${JSON.stringify(candidate?.safetyRatings?.map((r: any) => `${r.category}:${r.probability}`) || [])}). Try rephrasing the prompt.`)
    }

    const { imageUrl, outputs, geminiText } = extractOutputParts(answer, task)

    if (imageUrl && outputs.length > 0) {
      if (attempt > 1) console.log(`[Gemini ${label}] Produced ${outputs.length} part(s) on attempt ${attempt}/${MAX_RETRIES}`)
      return { imageUrl, outputs, geminiText, model, ...(notice ? { notice } : {}) }
    }

    const textParts = answer.filter((p: any) => p.text).map((p: any) => p.text)
    if (textParts.length > 0) lastTextResponse = textParts.join(' ').slice(0, 200)
    console.warn(`[Gemini ${label}] No image attempt ${attempt}/${MAX_RETRIES}.${lastTextResponse ? ` Model said: "${lastTextResponse.slice(0, 100)}"` : ''}`)

    if (attempt < MAX_RETRIES) {
      await new Promise(r => setTimeout(r, 1000 * attempt))
    }
  }

  throw new Error(`No image in Gemini ${label} response after ${MAX_RETRIES} attempts.${lastTextResponse ? ` Model said: "${lastTextResponse.slice(0, 150)}"` : ''} Try rephrasing the prompt.`)
}

// Analyze an image to identify its elements
export async function analyzeImage(imageBase64: string): Promise<ImageAnalysisResult> {
  requireApiKey()

  const parts = [
    {
      inline_data: {
        mime_type: 'image/jpeg',
        data: imageBase64.replace(/^data:image\/\w+;base64,/, '')
      }
    },
    {
      text: `You are a Creative Director analyzing an image for a booking page project.

Analyze this image in DETAIL and respond in JSON format only:
{
  "elements": ["list", "of", "distinct", "elements", "people", "animals", "objects", "architectural features"],
  "description": "A detailed 3-4 sentence description of the image: what's in it, the mood, lighting, colors, composition, setting. Be vivid and specific.",
  "suggestedExtractions": ["Extract the [element] to neutral background", ...],
  "category": "hero|portrait|product|interior|atmosphere|branding|food|landscape",
  "usefulness": "How useful is this image for a landing page? What could it be used for?",
  "colors": ["#hex1", "#hex2", "#hex3"] // dominant colors
}

Be extremely specific:
- People: describe clothing, pose, age, expression (e.g., "man in white thobe with falcon on arm, sitting cross-legged")
- Animals: species, color, position, expression (e.g., "sleek black cat with golden eyes, seated regally")
- Setting: location type, lighting, time of day, atmosphere
- Objects: include cultural or unique items (e.g., "traditional brass dallah coffee pot")
- Composition: foreground/background, what draws the eye

Return ONLY valid JSON, no other text.`
    }
  ]

  const response = await postGenerateContent({
    contents: [{ parts }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 4096, // thinking counts toward this on Gemini 3.x (500-650 tokens here); 1024 cut the JSON off
    },
    safetySettings: SAFETY_OFF
  }, TEXT_MODEL)

  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Gemini Analysis API error: ${error}`)
  }

  const data = await response.json()
  const text = answerParts(data).find((p: any) => p.text)?.text || ''

  // Parse JSON from response
  const jsonMatch = text.match(/\{[\s\S]*\}/)
  if (jsonMatch) {
    try {
      return JSON.parse(jsonMatch[0])
    } catch (e) {
      console.error('Failed to parse analysis JSON:', e)
    }
  }

  // Return default if parsing fails
  return {
    elements: [],
    description: 'Could not analyze image',
    suggestedExtractions: []
  }
}

// Thin wrapper — other routes import this name
export async function editImageWithText(request: ImageEditRequest): Promise<GeminiImageResult> {
  return callGemini({
    prompt: request.instruction,
    sourceImages: request.sourceImages.map((img) => sniffDataUrl(img)),
    sourceFilenames: request.sourceFilenames,
    imageSize: request.imageSize,
    aspectRatio: request.aspectRatio,
  })
}

/**
 * WP-6B Turn 2: Describe a generated image.
 *
 * Used as fallback when Turn 1 (generate/edit) didn't return a text description.
 * TEXT-only response — no image generation, cheap and fast.
 *
 * Returns a grounded ~100-word visual description of the actual pixels,
 * NOT a restatement of the prompt.
 */
export async function describeGeneratedImage(
  imageBase64: string,
  context?: { prompt?: string; mode?: string; sourceFilenames?: string[] }
): Promise<string | null> {
  if (!isGeminiConfigured()) return null

  try {
    const parts: any[] = [
      {
        inline_data: {
          mime_type: 'image/jpeg',
          data: imageBase64.replace(/^data:image\/\w+;base64,/, '')
        }
      },
      {
        text: `Describe this image in ~100 words. This is an AI-generated image${context?.mode ? ` (${context.mode} mode)` : ''}${context?.sourceFilenames?.length ? ` using source images: ${context.sourceFilenames.join(', ')}` : ''}.

Describe what you SEE in the final image — not what was requested. Include:
- Subject matter and composition
- Lighting and dominant colors
- Mood and atmosphere
- Any specific distinguishing details
${context?.sourceFilenames?.length ? `\nWhen referencing source material, use the original filenames (${context.sourceFilenames.join(', ')}), not generic labels.` : ''}

Be vivid and specific. This description will be used for future edits and version tracking.`
      }
    ]

    const response = await postGenerateContent({
      contents: [{ parts }],
      generationConfig: {
        responseModalities: ['TEXT'],
        temperature: 0.2,
        maxOutputTokens: 2048, // incl. thinking (Gemini 3.x)
      },
      safetySettings: SAFETY_OFF
    }, TEXT_MODEL)

    if (!response.ok) {
      console.error(`[Turn 2] Gemini API error: ${response.status}`)
      return null
    }

    const data = await response.json()
    const text = answerParts(data).find((p: any) => p.text)?.text
    if (text?.trim()) {
      console.log(`[Turn 2] Description: ${text.trim().length} chars`)
      return text.trim()
    }

    return null
  } catch (err) {
    console.error('[Turn 2] describeGeneratedImage failed:', err)
    return null
  }
}

