import type { Metadata } from "next";
import "@fontsource/gloock/400.css";
import "@fontsource/instrument-sans/400.css";
import "@fontsource/instrument-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./globals.css";

export const metadata: Metadata = { title: "D&G Utskick", robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sv">
      <body>
        <header className="site">
          <span className="mark">D<span>&amp;</span>G</span>
          <span className="tag">Utskick</span>
        </header>
        <main className="wide">{children}</main>
        <footer className="site">danielssongentry.se</footer>
      </body>
    </html>
  );
}
