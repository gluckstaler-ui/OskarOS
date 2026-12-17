# scroll-craft — upstream copy

- Source: https://github.com/nateherkai/scroll-craft, folder `plugins/nateherk-design/skills/scroll-craft/` (+ `LICENSE`, MIT).
- Pin: `75d81f74e83692add18cd7a8a8e078b8a887a579` (v0.3.1, 2026-09-30). Brought in 17 Dec 2026 on Ralph's word.
- **Untouched.** Everything Oskar-specific lives in `skills/references/scroll-craft-oskar.md` (read first). The skill
  predates Nano Banana 3: its picture pipeline (`scripts/kie.mjs`, kie.ai, Seedream, Kling) is not used in Oskar.
- **Kept current by the nightly run** (`agents/CONSULAR-NIGHTLY-AUDIT.md` § 6): when upstream moves past the pin, the
  folder is replaced with upstream's, the pin moves, and the overlay is re-read against what changed.
