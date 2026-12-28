import Link from "next/link";
import Image from "next/image";
import { repository, siteName } from "./site";
import DownloadPicker from "./DownloadPicker";
import ScrollHeader from "./ScrollHeader";
import styles from "./page.module.css";

const releases = `${repository}/releases`;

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
      <DownloadPicker />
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
        <DownloadPicker header />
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
