import type { Metadata, Viewport } from 'next'
import './globals.css'
import { RegisterSW } from '@/components/RegisterSW'
import { DisplayBoot } from '@/components/DisplayBoot'
import { BOOT_SCRIPT } from '@/lib/client/display'
import { BOOT_CSS, BOOT_MARKUP } from '@/lib/bootScreen'
import { BootGate } from '@/components/BootGate'

export const metadata: Metadata = {
  title: 'StuFood',
  description: 'Self-hosted nutrition, supplement and body-weight tracking. Your data, your server.',
  applicationName: 'StuFood',
  appleWebApp: { capable: true, title: 'StuFood', statusBarStyle: 'black-translucent' },
  icons: { icon: '/icons/favicon-32.png', apple: '/icons/apple-touch-icon.png' },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
    { media: '(prefers-color-scheme: light)', color: '#f2f2f7' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // Android: the keyboard shrinks the layout, so bottom sheets stay above it
  interactiveWidget: 'resizes-content',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* theme, accent, text size and motion before the first paint, so a choice made on this device never flashes */}
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        <style dangerouslySetInnerHTML={{ __html: BOOT_CSS }} />
      </head>
      <body>
        {/* the boot screen, painted with the HTML before any script (lib/bootScreen.ts) */}
        <div dangerouslySetInnerHTML={{ __html: BOOT_MARKUP }} suppressHydrationWarning />
        {children}
        <RegisterSW />
        <DisplayBoot />
        <BootGate />
      </body>
    </html>
  )
}
