/**
 * Unit tests for lib/session-config.ts (Ralph 2026-05-04).
 *
 * Locks in the 3-tier resolveConfig precedence and the atomic write
 * semantics. The toggle UX depends on these — if precedence regresses,
 * the TopBar pill goes dead again.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  readSessionConfig,
  writeSessionConfig,
  resolveConfig,
  resolveWebDevExecution,
  DEFAULT_SESSION_CONFIG,
} from './session-config'
import { existsSync, rmSync, mkdirSync, readdirSync } from 'fs'
import { join } from 'path'
import { BRAIN_MODELS, GEMINI_WEBDEV_ID, SONNET_WEBDEV_ID } from './models'

const TEST_SESSION_ID = '__test-session-config__'
const TEST_SESSION_DIR = join(process.cwd(), 'public', TEST_SESSION_ID)

beforeEach(() => {
  if (existsSync(TEST_SESSION_DIR)) {
    rmSync(TEST_SESSION_DIR, { recursive: true, force: true })
  }
  mkdirSync(TEST_SESSION_DIR, { recursive: true })
})

afterEach(() => {
  if (existsSync(TEST_SESSION_DIR)) {
    rmSync(TEST_SESSION_DIR, { recursive: true, force: true })
  }
})

describe('readSessionConfig', () => {
  it('returns DEFAULT_SESSION_CONFIG when file does not exist', () => {
    const cfg = readSessionConfig(TEST_SESSION_ID)
    expect(cfg.webDevModel).toBe(DEFAULT_SESSION_CONFIG.webDevModel)
    expect(cfg.cdModel).toBe(DEFAULT_SESSION_CONFIG.cdModel)
    expect(cfg.billingMode).toBe(DEFAULT_SESSION_CONFIG.billingMode)
  })

  it('returns DEFAULT_SESSION_CONFIG on malformed JSON', () => {
    const path = join(TEST_SESSION_DIR, 'logs', '_session-config.json')
    require('fs').mkdirSync(join(TEST_SESSION_DIR, 'logs'), { recursive: true })
    require('fs').writeFileSync(path, '{ not valid json', 'utf-8')
    const cfg = readSessionConfig(TEST_SESSION_ID)
    expect(cfg.webDevModel).toBe(DEFAULT_SESSION_CONFIG.webDevModel)
  })

  it('merges partial file over defaults so a missing field still resolves', () => {
    const path = join(TEST_SESSION_DIR, 'logs', '_session-config.json')
    require('fs').mkdirSync(join(TEST_SESSION_DIR, 'logs'), { recursive: true })
    require('fs').writeFileSync(path, JSON.stringify({ webDevModel: 'claude-sonnet-4-6' }), 'utf-8')
    const cfg = readSessionConfig(TEST_SESSION_ID)
    expect(cfg.webDevModel).toBe('claude-sonnet-4-6')
    // Other fields fall back to default
    expect(cfg.cdModel).toBe(DEFAULT_SESSION_CONFIG.cdModel)
    expect(cfg.billingMode).toBe(DEFAULT_SESSION_CONFIG.billingMode)
  })
})

describe('writeSessionConfig', () => {
  it('creates the file with merged values + fresh updatedAt', () => {
    const before = new Date().toISOString()
    const result = writeSessionConfig(TEST_SESSION_ID, { webDevModel: GEMINI_WEBDEV_ID })
    expect(result.webDevModel).toBe(GEMINI_WEBDEV_ID)
    expect(result.updatedAt >= before).toBe(true)
    // Other fields keep defaults
    expect(result.cdModel).toBe(DEFAULT_SESSION_CONFIG.cdModel)
    // Round-trip — read should match
    const readBack = readSessionConfig(TEST_SESSION_ID)
    expect(readBack.webDevModel).toBe(GEMINI_WEBDEV_ID)
  })

  it('partial updates merge over existing values', () => {
    writeSessionConfig(TEST_SESSION_ID, { webDevModel: SONNET_WEBDEV_ID, billingMode: 'api' })
    const second = writeSessionConfig(TEST_SESSION_ID, { webDevModel: SONNET_WEBDEV_ID })
    expect(second.webDevModel).toBe(SONNET_WEBDEV_ID)
    // billingMode preserved from the prior write
    expect(second.billingMode).toBe('api')
  })

  it('does not leave orphaned .tmp files after a successful write', () => {
    writeSessionConfig(TEST_SESSION_ID, { webDevModel: SONNET_WEBDEV_ID })
    const files = readdirSync(TEST_SESSION_DIR)
    const tmps = files.filter((f) => f.endsWith('.tmp'))
    expect(tmps).toEqual([])
  })
})

describe('resolveConfig — 3-tier precedence', () => {
  it('override wins over file value', () => {
    writeSessionConfig(TEST_SESSION_ID, { cdModel: BRAIN_MODELS.opus.id })
    const resolved = resolveConfig(
      'cdModel',
      BRAIN_MODELS.opus.id,  // override
      TEST_SESSION_ID,
      BRAIN_MODELS.opus.id,  // default — should be ignored
    )
    expect(resolved).toBe(BRAIN_MODELS.opus.id)
  })

  it('file wins over default when override is undefined', () => {
    writeSessionConfig(TEST_SESSION_ID, { cdModel: BRAIN_MODELS.opus.id })
    const resolved = resolveConfig(
      'cdModel',
      undefined,
      TEST_SESSION_ID,
      BRAIN_MODELS.opus.id,
    )
    expect(resolved).toBe(BRAIN_MODELS.opus.id)
  })

  it('default wins when neither override nor file specifies a non-default value', () => {
    // No file written → file value will equal DEFAULT_SESSION_CONFIG.cdModel,
    // so resolveConfig should return the caller's defaultValue.
    const resolved = resolveConfig(
      'cdModel',
      undefined,
      TEST_SESSION_ID,
      BRAIN_MODELS.opus.id,  // caller-specified default differs from schema default
    )
    expect(resolved).toBe(BRAIN_MODELS.opus.id)
  })

  it('treats null override the same as undefined', () => {
    writeSessionConfig(TEST_SESSION_ID, { cdModel: BRAIN_MODELS.opus.id })
    const resolved = resolveConfig(
      'cdModel',
      null,
      TEST_SESSION_ID,
      BRAIN_MODELS.opus.id,
    )
    expect(resolved).toBe(BRAIN_MODELS.opus.id)
  })
})

describe('resolveWebDevExecution — combo helper', () => {
  it('returns both fields with override precedence', () => {
    writeSessionConfig(TEST_SESSION_ID, { webDevModel: SONNET_WEBDEV_ID, webDevMode: 'cli' })
    const result = resolveWebDevExecution(
      { mode: 'api', model: GEMINI_WEBDEV_ID },
      TEST_SESSION_ID,
    )
    expect(result.mode).toBe('api')
    expect(result.model).toBe(GEMINI_WEBDEV_ID)
  })

  it('falls back to file when no override', () => {
    writeSessionConfig(TEST_SESSION_ID, { webDevModel: SONNET_WEBDEV_ID, webDevMode: 'api' })
    const result = resolveWebDevExecution(undefined, TEST_SESSION_ID)
    expect(result.model).toBe(SONNET_WEBDEV_ID)
    expect(result.mode).toBe('api')
  })

  it('falls back to default when no override and no file', () => {
    const result = resolveWebDevExecution(undefined, TEST_SESSION_ID)
    expect(result.mode).toBe('cli')
    expect(result.model).toBe(SONNET_WEBDEV_ID)  // padawan default = Sonnet (lib/session-config.ts DEFAULTS: a virgin session sits on the FABLE preset)
  })
})
