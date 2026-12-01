// ============================================================================
// lib/session-conversation.ts — Canonical SESSION.md conversation parser.
//
// Shared by Brief (app/page.tsx), Image (AdvancedMode via app/page.tsx), and
// Studio (CanvasHost.tsx) so every surface displays the exact same full
// conversation history.
//
// Supports all historical & current SESSION.md formats:
//   1. `#### CD → User | 06:18:32`, `#### User | 16:40:09`,
//      `#### CD | 2026-05-09 17:40:11`, `#### User | 2026-11-29 16:55` (no :SS)
//      appearing under `## Discovery Q&A`, `## Conversation Log`,
//      `## USER SESSION DATA`, `## ACTIVE`, etc.
//   2. `## CD Activity` entries written by lib/chat-logger.ts (`logToChat`):
//      `### 2026-11-29T17:31:51.092Z — user|cd-reply|cd-rewrite|cd-verdict-fail|cd-evaluation`
//
// Preserves internal markdown headings (e.g. `## ✦ What landed`) inside CD
// replies, strips trailing `---` horizontal rules and `_source: ..._` metadata
// lines, skips system / action entries, and collapses exact duplicate replay turns.
// ============================================================================
import type { ConversationMessage } from './types'

const DIALOGUE_HEADER_RE =
  /^#{2,4}\s+(CD|User|COO)\s*(?:→|->)?\s*(?:User|CD|COO)?\s*\|\s*((?:\d{4}-\d{2}-\d{2}\s+)?\d{2}:\d{2}(?::\d{2})?)\s*$/i

const CD_ACTIVITY_HEADER_RE =
  /^###\s+(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+[—-]\s+(user|cd-reply|cd-rewrite|cd-verdict-fail|cd-evaluation)(?:\s+[—-]\s+(.+))?\s*$/i

const STRUCTURAL_H2_RE =
  /^##\s+(?:Workflow State|Todos|STATE|LEDGER|Discovery Summary|Discovery\b|DISCOVERY\b|Vibes Built|ACTIVE\b|USER SESSION DATA|Conversation Log|CD Activity|Current State)\b/i

const STRUCTURAL_H3_RE = /^###\s+(?:STATE|LEDGER|ACTIVE)\s*$/

function cleanTurnBody(lines: string[], isActivity: boolean): string {
  let body = lines.join('\n').trim()
  if (isActivity) {
    // Strip `_source: studio_` / `_source: image-mode:edit_` metadata preamble written by logToChat
    body = body.replace(/^_source:\s*[^\n]+_\s*\n+/i, '').trim()
  }
  // Strip trailing horizontal rule dividers (`---`) between SESSION.md turns
  body = body.replace(/(?:\n\s*---+\s*)+$/, '').trim()
  return body
}

function shouldSkipMessage(role: 'user' | 'assistant', content: string): boolean {
  if (!content) return true
  if (content.startsWith('**Action:**')) return true
  if (content.startsWith('[OSKAR-SYSTEM ')) return true
  if (role === 'assistant') {
    if (content.startsWith('## SEVERITY') || content.startsWith('## VERDICT')) return true
  }
  return false
}

export function parseConversationLog(sessionMd: string): ConversationMessage[] {
  if (!sessionMd || typeof sessionMd !== 'string') return []

  const lines = sessionMd.replace(/\r\n/g, '\n').split('\n')
  const out: ConversationMessage[] = []

  type ActiveTurn = {
    role: 'user' | 'assistant'
    timeKey: string
    isActivity: boolean
    lines: string[]
  }

  let current: ActiveTurn | null = null

  const flush = () => {
    if (!current) return
    const content = cleanTurnBody(current.lines, current.isActivity)
    const role = current.role
    const timeKey = current.timeKey
    current = null

    if (shouldSkipMessage(role, content)) return

    // Deduplicate exact back-to-back replay writes (same role, timestamp, and body)
    const prev = out[out.length - 1]
    if (prev && prev.role === role && prev.content === content && prev.id.startsWith(`loaded-${timeKey}-`)) {
      return
    }

    const parsedTs =
      /^\d{4}-\d{2}-\d{2}T/.test(timeKey)
        ? timeKey
        : /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(timeKey)
          ? new Date(timeKey.replace(' ', 'T')).toISOString()
          : new Date().toISOString()

    out.push({
      id: `loaded-${timeKey}-${out.length}`,
      role,
      content,
      timestamp: Number.isNaN(Date.parse(parsedTs)) ? new Date().toISOString() : parsedTs,
    })
  }

  for (const line of lines) {
    const dm = DIALOGUE_HEADER_RE.exec(line)
    if (dm) {
      flush()
      current = {
        role: dm[1].toLowerCase() === 'user' ? 'user' : 'assistant',
        timeKey: dm[2].trim(),
        isActivity: false,
        lines: [],
      }
      continue
    }

    const am = CD_ACTIVITY_HEADER_RE.exec(line)
    if (am) {
      flush()
      current = {
        role: am[2].toLowerCase() === 'user' ? 'user' : 'assistant',
        timeKey: am[1].trim(),
        isActivity: true,
        lines: [],
      }
      continue
    }

    if (STRUCTURAL_H2_RE.test(line) || STRUCTURAL_H3_RE.test(line)) {
      flush()
      continue
    }

    if (current) {
      current.lines.push(line)
    }
  }

  flush()
  return out
}
