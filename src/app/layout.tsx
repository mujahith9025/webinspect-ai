import type { Metadata } from "next";
import type { ReactNode } from "react";
import { IBM_Plex_Mono, Schibsted_Grotesk } from "next/font/google";
import { WorkspaceProvider } from "@/components/workspace/WorkspaceProvider";
import "./globals.css";

const schibstedGrotesk = Schibsted_Grotesk({
  variable: "--font-schibsted-grotesk",
  subsets: ["latin"],
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  weight: ["400", "500", "600"],
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://webinspect-ai.vercel.app"
  ),
  title: "WebInspect AI — Website Inspection Ledger",
  description:
    "Deterministic website quality inspection ledger for SEO, performance, accessibility, links, images, and content.",
  openGraph: {
    title: "WebInspect AI — The Inspection Ledger",
    description:
      "Deterministic website inspection ledger with selector evidence, weighted site health, Core Web Vitals, and grounded AI reporting.",
    type: "website",
    images: [
      {
        url: "/og-ledger.png",
        width: 1200,
        height: 630,
        alt: "WebInspect AI — The Inspection Ledger weighted 6-layer social preview card",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "WebInspect AI — The Inspection Ledger",
    description:
      "Deterministic website quality audit with grounded explanations and B&W ledger PDF reports.",
    images: ["/og-ledger.png"],
  },
};

const themeInitScript = `
(function() {
  try {
    var stored = localStorage.getItem('webinspect-theme');
    var theme = stored === 'dark' || stored === 'light'
      ? stored
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="light"
      suppressHydrationWarning
      className={`${schibstedGrotesk.variable} ${ibmPlexMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full flex flex-col">
        <a href="#ledger-main" className="skip-link">
          Skip to inspection ledger
        </a>
        <WorkspaceProvider>{children}</WorkspaceProvider>
      </body>
    </html>
  );
}
