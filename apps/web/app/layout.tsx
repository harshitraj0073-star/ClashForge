import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CLASHFORGE — Instant 1v1 3D Arena Duel",
  description:
    "Zero-login, instant-link 1v1 3D arena duel in a sunlit sandstone colosseum. Choose Duelist, Vanguard, or Juggernaut and master Sword & Shield, Great Sword, Iron Gauntlets, or Battle Axe with server-authoritative parry & guard-break combat.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#c7d8e8] text-stone-900 antialiased">
        {children}
      </body>
    </html>
  );
}
