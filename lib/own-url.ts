// ============================================================================
// lib/own-url.ts — this Oskar install's own address (WP-MAIN-REFACTOR-001 item 8).
//
// NEXT_PUBLIC_BASE_URL when it is set (the hub's public address), otherwise localhost on the port the
// server listens on: PORT, as server.js reads it (3000 when unset). The practice's mini runs Oskar on 2000
// because FileMaker holds 3000 — until 1 Dec 2026 seventeen files said 3000 and the practice kept a copy of
// each saying 2000. mcp-server/own-url.ts is the same rule for the MCP server's own build.
// ============================================================================
export function ownUrl(): string {
  return process.env.NEXT_PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || '3000'}`
}
