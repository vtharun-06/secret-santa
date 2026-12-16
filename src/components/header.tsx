"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Only the organiser starts and runs a draw. People who joined a group
 * (personal pages and the group invite page) get no way to start one.
 */
export function Header() {
  const path = usePathname() ?? "/";
  const participantView = path.startsWith("/me/") || path.startsWith("/join/");
  const brand = (
    <>
      <span className="brand-mark" aria-hidden>✶</span> Gift Draw
    </>
  );
  return (
    <header className="topbar">
      {participantView ? (
        <span className="brand">{brand}</span>
      ) : (
        <Link href="/" className="brand">{brand}</Link>
      )}
      {path === "/" && (
        <Link href="/new" className="btn small">Start a draw</Link>
      )}
    </header>
  );
}
