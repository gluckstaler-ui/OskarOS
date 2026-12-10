/** @type {import('next').NextConfig} */
const nextConfig = {
  // The deploy's build id (scripts/deploy-server.sh: the git commit + build time). With it Next knows when a
  // tab runs an older build than the server and loads the page fresh instead of calling a server action the
  // new build doesn't have ("Failed to find Server Action"). Unset on a dev server.
  deploymentId: process.env.OSKAR_DEPLOYMENT_ID || undefined,
  // The hub has 2 GB for everything (10 Dec 2026, measured): `next build` holds ~0.8 GB after compiling and its
  // type check wants ~1 GB beside it. ops/hub-build.sh runs `tsc --noEmit` first, alone, then builds with this set.
  typescript: { ignoreBuildErrors: process.env.OSKAR_BUILD_TYPECHECKED === '1' },
  // The dev-mode "N" badge sits bottom-left — exactly where the phone layout's
  // first bottom-bar button lives (Ralph 2026-11-04, responsive /crm).
  devIndicators: false,
  // Next 16 dev blocks its dev resources (the HMR socket) for any host other than localhost; the page then
  // never hydrates and gets no hot updates (Praxis Oppliger 2026-11-01, server.log: "Blocked cross-origin
  // request … /_next/webpack-hmr"). The machine's own names; a site's public domains go in on that machine.
  allowedDevOrigins: ['*.local', '127.0.0.1'],
  experimental: {
    // A build on the hub, which has 2 GB for everything (ops/hub-build.sh sets both; unset elsewhere): Next takes one
    // page-data worker per core (the hub shows 24 → 23 workers), and Turbopack keeps what it compiled in memory.
    ...(process.env.OSKAR_BUILD_CPUS ? { cpus: Number(process.env.OSKAR_BUILD_CPUS) } : {}),
    ...(process.env.OSKAR_BUILD_TURBO_MB ? { turbopackMemoryLimit: Number(process.env.OSKAR_BUILD_TURBO_MB) * 1024 * 1024 } : {}),
    serverActions: {
      bodySizeLimit: '10mb',
      // HTTP/2 dev proxy (Caddy on :8443 -> next dev :3000). Without this,
      // Next's server-action origin check rejects POSTs that arrive via the
      // proxy host. Both allowed so :3000 still works directly. Ralph 2026-06-03.
      allowedOrigins: ['localhost:8443', 'localhost:3000'],
    },
  },
  // WP-CRM-F19 (2026-05-25): Baileys + pino are native-ish CJS modules with
  // dynamic requires. Bundling them via Next.js's webpack pipeline yields
  // build errors and runtime "cannot find module" failures. Marking them
  // external tells Next.js to leave them in node_modules and require() them
  // at runtime — the only way to embed the WhatsApp runtime in the Next.js
  // server process.
  serverExternalPackages: [
    '@whiskeysockets/baileys',
    'pino',
    'pino-pretty',
    'qrcode',
    // WP-CRM-F22 (2026-05-25): better-sqlite3 is a native-binding module;
    // proper-lockfile uses dynamic requires for graceful-fs fallback. Both
    // must be external for the embedded CRM store to load at runtime.
    'better-sqlite3',
    'proper-lockfile',
    // Scout capture (2026-06-19): puppeteer is the same kind of native package
    // as the rest of this list, and was the ONLY one missing. Without it,
    // turbopack compiles `import puppeteer` to externalImport('puppeteer-<hash>')
    // which throws `open EEXIST` in the long-running server (the Scout capture
    // bug). Chrome + the library work fine in a fresh process — it's purely this
    // externalization gap. Listing it makes Next require() it natively, no wrapper.
    'puppeteer',
  ],
}

module.exports = nextConfig
