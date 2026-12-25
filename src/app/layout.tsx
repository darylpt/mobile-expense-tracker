import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { TransactionProvider } from "@/context/TransactionContext";
import { QuickAddProvider } from "@/context/QuickAddContext";
import { QuickAddSheet } from "@/components/forms/QuickAddSheet";
import { LayoutWithError } from "@/components/layout/LayoutWithError";
import { AutoBackup } from "@/components/layout/AutoBackup";
import { ThemeSync } from "@/components/layout/ThemeSync";
import { THEME_INIT_SCRIPT } from "@/lib/theme-script";

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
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
