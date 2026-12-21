import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Proclaim — Pre-claim and post-claim denial scanner",
  description: "Scan 837 claims before you submit and 835 remits after you're paid. Built for primary care, pediatrics and urgent care in Arizona.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
