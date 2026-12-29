"use client";
import Link from "next/link";

export function Brand() {
  return (
    <Link href="/" className="brand">
      <span className="mark">P</span>
      <span>Pro<span className="metal">claim</span></span>
    </Link>
  );
}

export default function Nav({ right }: { right?: React.ReactNode }) {
  return (
    <nav className="nav">
      <div className="wrap">
        <Brand />
        <div className="links">
          <Link href="/#scanners" className="hide-sm">Scanners</Link>
          <Link href="/#arizona" className="hide-sm">Arizona</Link>
          <Link href="/#how" className="hide-sm">How it works</Link>
          <Link href="/pricing" className="hide-sm">Pricing</Link>
          {right ?? (
            <>
              <Link href="/login">Sign in</Link>
              <Link href="/signup" className="btn sm">Start free scan</Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
