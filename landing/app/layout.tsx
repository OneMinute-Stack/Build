import type { Metadata } from "next";
import localFont from "next/font/local";
import { Geist_Mono } from "next/font/google";
import { Footer, Navigation } from "./SiteNavigation";
import { siteName, siteUrl } from "./site";
import "./globals.css";

const inter = localFont({ src: "./InterVariable.woff2", weight: "100 900", variable: "--font-inter" });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: siteName,
  applicationName: siteName,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable} antialiased`}>
      <body>
        <Navigation />
        {children}
        <Footer />
      </body>
    </html>
  );
}
