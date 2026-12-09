import type { Metadata } from "next";
import "./tokens.css";
import "./globals.css";
import "./ui.css";
import { AviationProvider } from "@/lib/aviationContext";
import Toaster from "@/components/ui/Toaster";
import SelectSearch from "@/components/ui/SelectSearch";

export const metadata: Metadata = {
  title: "Orbelo | Private Jet Booking & Charter Management",
  description: "Executive Private Jet Booking Management, Flight Operations, Quotations, Invoices, Flight Briefs & Charter Agreements.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,500;1,600&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;1,400&family=Manrope:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="antialiased bg-[var(--paper)] text-[var(--ink)]">
        <AviationProvider>{children}</AviationProvider>
        <Toaster />
        <SelectSearch />
      </body>
    </html>
  );
}
