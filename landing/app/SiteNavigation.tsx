import Link from "next/link";
import Image from "next/image";
import { repository, siteName } from "./site";
import ScrollHeader from "./ScrollHeader";
import styles from "./page.module.css";

const releases = `${repository}/releases`;
const downloads = "/download";
const macDownload = process.env.MACOS_DOWNLOAD_URL;

function Brand() {
  return (
    <Link href="/" className={styles.brand}>
      <Image src="/brand-bolt.svg" width={17} height={24} alt="" />
      <Image src="/brand-name.svg" width={148} height={25} alt={siteName} loading="eager" />
    </Link>
  );
}

export function DownloadActions() {
  return (
    <div className={styles.actions} id="downloads">
      {macDownload && (
        <a className={styles.download} href={macDownload}>
          <Image src="/apple.svg" width={18} height={18} alt="" />
          Download for macOS
        </a>
      )}
      <a className={styles.download} href={`${downloads}/OneMinute-Build-windows-x86_64.exe`}>
        Download for Windows
      </a>
      <a className={styles.download} href={`${downloads}/OneMinute-Build-linux-x86_64.AppImage`}>
        Linux AppImage
      </a>
      <a className={styles.secondary} href={`${downloads}/OneMinute-Build-linux-x86_64.deb`}>
        Linux .deb
      </a>
      <a className={styles.secondary} href={repository}>
        <Image src="/github.svg" width={18} height={18} alt="" />
        View on GitHub
      </a>
    </div>
  );
}

export function Navigation() {
  return (
    <ScrollHeader>
      <nav className={styles.nav} aria-label="Main">
        <Brand />
        <div className={styles.links}>
          <Link href="/#workflow">Workflow</Link>
          <Link href="/#agents">Agents</Link>
          <a href={`${repository}#readme`}>Docs</a>
          <a href={releases}>Changelog</a>
        </div>
        <Link className={styles.download} href="/#downloads">
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
          </svg>
          Download
        </Link>
      </nav>
    </ScrollHeader>
  );
}

export function Footer() {
  return (
    <footer className={styles.footer}>
      <div>
        <Brand />
        <p>© 2026 OneMinute Stack Inc.</p>
      </div>
      <nav className={styles.links} aria-label="Footer">
        <a href={`${repository}#readme`}>Docs</a>
        <a href={releases}>Changelog</a>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
      </nav>
    </footer>
  );
}
