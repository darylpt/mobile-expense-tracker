import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { TransactionProvider } from "@/context/TransactionContext";
import { QuickAddProvider } from "@/context/QuickAddContext";
import { QuickAddSheet } from "@/components/forms/QuickAddSheet";
import { LayoutWithError } from "@/components/layout/LayoutWithError";
import { AutoBackup } from "@/components/layout/AutoBackup";
import { ThemeSync } from "@/components/layout/ThemeSync";
import { ServiceWorkerRegistration } from "@/components/layout/ServiceWorkerRegistration";
import { THEME_INIT_SCRIPT } from "@/lib/theme-script";

// Self-hosted latin variable fonts (same families formerly fetched from
// Google Fonts via next/font/google). Local files keep builds deterministic and
// offline-safe, and avoid Next.js Google-font loader failures when Google
// returns extensionless font URLs (vercel/next.js#99114).
const plusJakartaSans = localFont({
  src: "./fonts/plus-jakarta-sans-latin.woff2",
  variable: "--font-jakarta",
  weight: "400 700",
  style: "normal",
  display: "swap",
  adjustFontFallback: "Arial",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  variable: "--font-jetbrains",
  weight: "400 700",
  style: "normal",
  display: "swap",
  adjustFontFallback: "Arial",
});

export const metadata: Metadata = {
  title: "Expense Tracker",
  description:
    "A personal expense tracker PWA that stores data locally in your browser.",
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  themeColor: '#f7f6fb',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
      suppressHydrationWarning
      data-scroll-behavior="smooth"
    >
      <head>
        {/* PWA full-screen meta tags */}
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta
          name="apple-mobile-web-app-status-bar-style"
          content="default"
        />
        <meta name="apple-mobile-web-app-title" content="Expense Tracker" />
        <link rel="apple-touch-icon" href="/icons/icon-192x192.png" />
        <script
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
          suppressHydrationWarning
        />
      </head>
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <ServiceWorkerRegistration />
        <ThemeSync />
        <AuthProvider>
          <AuthGuard>
            <TransactionProvider>
              <QuickAddProvider>
                <LayoutWithError>{children}</LayoutWithError>
                <QuickAddSheet />
              </QuickAddProvider>
              <AutoBackup />
            </TransactionProvider>
          </AuthGuard>
        </AuthProvider>
      </body>
    </html>
  );
}
