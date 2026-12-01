// ==========================================
// Thumbnail Generator
// On-demand screenshot generation for vibe HTML pages
//
// The capture itself runs in the puppeteer worker (lib/capture-spawn.ts thumbnailPage), one Chrome at a
// time on the machine. Until 1 Dec 2026 this module imported puppeteer into the Next server and kept a
// shared browser here; on awesome-ux.ch every thumbnail failed with "Failed to load external module
// puppeteer … open EEXIST" (850 times in stderr.log) — the long-running server can't load puppeteer.
// ==========================================

import { existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import { thumbnailPage } from './capture-spawn'

/**
 * Get the thumbnail path for a vibe
 */
export function getThumbnailPath(sessionId: string, vibeFile: string): string {
  const publicDir = join(process.cwd(), 'public')
  const thumbnailDir = join(publicDir, 'thumbnails', sessionId)

  // Mirror any subdir structure in vibeFile (VIBE-1/foo.html → thumbnails/SESSION/VIBE-1/)
  const subDir = vibeFile.includes('/') ? vibeFile.substring(0, vibeFile.lastIndexOf('/')) : ''
  const targetDir = subDir ? join(thumbnailDir, subDir) : thumbnailDir
  if (!existsSync(targetDir)) {
    mkdirSync(targetDir, { recursive: true })
  }

  // Generate thumbnail filename (vibe-1.html -> vibe-1.png)
  const thumbnailName = vibeFile.replace(/\.html$/, '.png')
  return join(thumbnailDir, thumbnailName)
}

/**
 * Check if thumbnail exists
 */
export function thumbnailExists(sessionId: string, vibeFile: string): boolean {
  const thumbnailPath = getThumbnailPath(sessionId, vibeFile)
  return existsSync(thumbnailPath)
}

/**
 * Get the public URL for a thumbnail
 */
export function getThumbnailUrl(sessionId: string, vibeFile: string): string {
  const thumbnailName = vibeFile.replace(/\.html$/, '.png')
  return `/thumbnails/${sessionId}/${thumbnailName}`
}

/**
 * Generate a thumbnail for a vibe HTML page
 * Returns the path to the generated thumbnail
 */
export async function generateThumbnail(
  sessionId: string,
  vibeFile: string,
  baseUrl: string
): Promise<string> {
  const thumbnailPath = getThumbnailPath(sessionId, vibeFile)

  // If thumbnail already exists, return it
  if (existsSync(thumbnailPath)) {
    return thumbnailPath
  }

  // one 1280×720 capture; admin.html / page.tsx scale the <img> down to display size
  await thumbnailPage(`${baseUrl}/${sessionId}/${vibeFile}`, thumbnailPath)
  return thumbnailPath
}

/**
 * Generate thumbnails for all vibes in a session
 */
export async function generateAllThumbnails(
  sessionId: string,
  vibeFiles: string[],
  baseUrl: string
): Promise<Map<string, string>> {
  const results = new Map<string, string>()

  for (const vibeFile of vibeFiles) {
    try {
      const path = await generateThumbnail(sessionId, vibeFile, baseUrl)
      results.set(vibeFile, path)
    } catch (error) {
      console.error(`[Thumbnail] Failed to generate for ${vibeFile}:`, error)
    }
  }

  return results
}
