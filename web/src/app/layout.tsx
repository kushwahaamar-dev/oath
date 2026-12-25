import type { Metadata, Viewport } from "next";
import { Archivo, Martian_Mono } from "next/font/google";
import Link from "next/link";

import { Fibres } from "@/components/Fibres";
import { ThemeToggle, themeScript } from "@/components/ThemeToggle";
import { challenge } from "@/lib/challenge";

import "./globals.css";
import styles from "./layout.module.css";

const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
});

const martian = Martian_Mono({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-martian",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:42013",
  ),
  title: {
    default: "Oath: try to steal an AI agent's money",
    template: "%s | Oath",
  },
  description:
    "An AI agent's private key, published. Try to take the money it can spend. A Solana program checks every payment against limits only the owner can change.",
  icons: challenge
    ? { icon: `/oath/${challenge.oath}/rosette.svg?icon` }
    : undefined,
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e3eeea" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0a1a" },
  ],
};

const MICROPRINT =
  "The agent's key can only ask. The program pays what the owner allowed. ";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${archivo.variable} ${martian.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Fibres />
        <a className="skip" href="#main">
          Skip to the content
        </a>
        <div className={styles.thread} aria-hidden="true">
          <span>{MICROPRINT.repeat(24)}</span>
        </div>
        <header className={styles.header}>
          <Link href="/" className={styles.mark}>
            Oath
          </Link>
          <nav aria-label="Main" className={styles.nav}>
            <Link href="/docs">Docs</Link>
            <a href="https://github.com/kushwahaamar-dev/oath">Source</a>
          </nav>
          <ThemeToggle />
        </header>
        <main id="main" className={styles.main}>
          {children}
        </main>
        <footer className={styles.footer}>
          <p>
            Oath is a Solana program. The money on this site is test money on
            devnet. The program and its limits are the real ones, and they have
            not been audited.
          </p>
        </footer>
      </body>
    </html>
  );
}
