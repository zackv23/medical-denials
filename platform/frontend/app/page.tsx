import Link from "next/link";
import Nav from "@/components/Nav";
import Spread from "@/components/Spread";

export default function Home() {
  return (
    <>
      <Nav />
      <header className="hero wrap">
        <div className="eyebrow"><span className="pill gold">New</span> Pre-claim + post-claim scanning for Arizona clinics</div>
        <h1>
          Stop denials <span className="metal">before</span> they happen.<br />Recover the ones <span className="metal">after</span>.
        </h1>
        <p className="lead">
          Drop in an ANSI X12 837 before you submit and Proclaim flags missing documentation, coding mismatches and payer rules, with the fix and the dollars at stake for every claim.
          Drop in an 835 after you&apos;re paid and it sorts every denial into what to correct, what to appeal and by when.
        </p>
        <div className="row" style={{ justifyContent: "center" }}>
          <Link href="/signup" className="btn">Scan your first file free</Link>
          <Link href="/login" className="btn ghost">Sign in</Link>
        </div>
        <p className="muted small" style={{ marginTop: 18 }}>Primary care · Pediatrics · Urgent care · 837P · 837I · 835</p>
      </header>

      <Spread />

      <footer className="footer">
        <div className="wrap row">
          <span>© {new Date().getFullYear()} Proclaim · Medical Care Protocol</span>
          <span className="spacer" />
          <span>Suggestions only: a certified coder or the treating clinician confirms every change.</span>
        </div>
      </footer>
    </>
  );
}
