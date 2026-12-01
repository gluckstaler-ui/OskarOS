import './globals.css'
import type { Metadata } from 'next'
import { Inter, JetBrains_Mono } from 'next/font/google'
import { SnackbarProvider } from '@/components/SnackbarProvider'
import { VersionWatch } from '@/components/VersionWatch'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
})

// Inter Tight for bold/display text (headers, titles)
const interTight = Inter({
  subsets: ['latin'],
  variable: '--font-display',
  display: 'swap',
  weight: ['500', '700', '900'],
})

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'OskarOS - Booking Pages That Don\'t Look Like Booking Pages',
  description: 'AI-powered creative team for your brand',
  icons: {
    // ?v=: Chrome keeps a favicon address that once failed (404 on the hub 23 Nov–1 Dec) — a new address is fetched
    icon: [{ url: '/favicons/oskar-firn.svg?v=20261201', type: 'image/svg+xml' }],
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${jetbrainsMono.variable}`}>
      <body>
        <SnackbarProvider>
          {children}
        </SnackbarProvider>
        {/* an open tab updates itself after a deploy (GET /api/version) */}
        <VersionWatch />
      </body>
    </html>
  )
}
