import type { Metadata } from "next";
import Image from "next/image";
import { DownloadActions } from "./SiteNavigation";
import HowItWorks from "./HowItWorks";
import WhyBuild from "./WhyBuild";
import Agents from "./Agents";
import { repository, siteName, siteUrl } from "./site";
import styles from "./page.module.css";

const title = `${siteName} | AI coding workspace for macOS, Windows and Linux`;
const description =
  "Build is a free, open-source workspace for macOS, Windows and Linux. Turn research and designs into working code with Codex or Claude Code.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/" },
  openGraph: { type: "website", siteName, title, description, url: "/" },
};

const structuredData = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: siteName,
  alternateName: "Build",
  url: `${siteUrl}/`,
  about: {
    "@type": "SoftwareApplication",
    name: siteName,
    alternateName: "Build",
    description,
    applicationCategory: "DeveloperApplication",
    operatingSystem: ["macOS", "Windows", "Linux"],
    isAccessibleForFree: true,
    sameAs: repository,
  },
};

export default function Home() {
  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, "\\u003c"),
        }}
      />
      <section className={styles.hero}>
        <h1>The next evolution of<br />Software Engineering.</h1>
        <p className={styles.description}>
          Research, design and code in one desktop workspace, so the context behind every decision stays with your project.
        </p>
        <DownloadActions />
        <p className={styles.free}>
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m5 12 4 4L19 6" />
          </svg>
          Free and open source
        </p>
        <p className={styles.note}>Uses your Codex or Claude Code plan, subject to your provider&apos;s limits</p>
        <div className={styles.preview}>
          <Image src="/build-workspace.svg" width={1200} height={620} loading="eager"
            alt="Build’s coding agent uses checkout research and design references to implement guest checkout in page.tsx." />
        </div>
      </section>
      <WhyBuild />
      <HowItWorks />
      <Agents />
    </main>
  );
}
