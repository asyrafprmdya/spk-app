import type { Metadata } from "next";
import { IBM_Plex_Sans, JetBrains_Mono, Silkscreen } from "next/font/google";
import "./globals.css";

const ibmPlex = IBM_Plex_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const mono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const pixel = Silkscreen({
  variable: "--font-pixel",
  subsets: ["latin"],
  weight: ["400", "700"],
});

export const metadata: Metadata = {
  title: "SPK Smartphone Wizard — Random Forest, AHP & TOPSIS",
  description: "Setup wizard retro pixel untuk klasifikasi segmen smartphone Random Forest, pembobotan AHP Saaty, dan peringkat TOPSIS.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="id" className={`${ibmPlex.variable} ${mono.variable} ${pixel.variable}`}>
      <body>{children}</body>
    </html>
  );
}