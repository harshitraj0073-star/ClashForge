import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CLASHFORGE — Instant 1v1 3D Arena Duel",
  description:
    "Zero-login, instant-link 1v1 3D weapon arena duel. Sword & Shield vs. War Hammer with server-authoritative parry & guard-break combat.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#06090f] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
