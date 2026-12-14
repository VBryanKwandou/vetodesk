import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { AppProvider } from "@/components/AppContext";
import { TopNav } from "@/components/TopNav";
import { Footer } from "@/components/Footer";
import { TakeOverModal } from "@/components/TakeOverModal";
import { WalkthroughModal } from "@/components/WalkthroughModal";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "700"],
  variable: "--font-display",
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "VetoDesk — Six-Agent Controlled Trading Desk",
  description:
    "Six isolated Grok trading desk agents (SCOUT, ANALYST, SKEPTIC, RISK, EXECUTOR, LOGGER) enforcing strict separation of powers, append-only logging, and Solana Devnet audit verification.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="light"
      className={`${spaceGrotesk.variable} ${plusJakarta.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col antialiased">
        <AppProvider>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:px-3 focus:py-2 focus:text-xs focus:font-semibold"
            style={{
              backgroundColor: "var(--action-primary)",
              color: "var(--on-action-primary)",
            }}
          >
            Skip to main content
          </a>
          <TopNav />
          <main id="main-content" className="flex-1">
            {children}
          </main>
          <Footer />
          <TakeOverModal />
          <WalkthroughModal />
        </AppProvider>
      </body>
    </html>
  );
}
