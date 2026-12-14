import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteHeader } from "@/components/site-header";
import { Providers } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "LeetLab — Learn DSA by pattern",
  description:
    "Recognize the pattern, apply it, and keep the reasoning. A pattern-first practice lab for data structures and algorithms.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <div className="flex min-h-dvh flex-col">
            <SiteHeader />
            <main className="flex flex-1 items-start justify-center px-6 py-10">{children}</main>
          </div>
        </Providers>
      </body>
    </html>
  );
}
