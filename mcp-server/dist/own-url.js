// mcp-server/own-url.ts — Oskar's own address for the MCP server (its build can't import ../lib; the rule is
// lib/own-url.ts's): OSKAR_BASE_URL or NEXT_PUBLIC_BASE_URL when set, else localhost on PORT (3000 when unset).
export function ownUrl() {
    return process.env.OSKAR_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || '3000'}`;
}
//# sourceMappingURL=own-url.js.map