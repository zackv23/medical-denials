"use client";
import { UserButton } from "@clerk/react";
import Link from "next/link";
import type { ReactNode } from "react";
import AuthRoot, { useConfig } from "@/components/Auth";
import { Brand } from "@/components/Nav";
import { TOKEN_KEY } from "@/lib/api";

function Right() {
  const cfg = useConfig();
  return (
    <div className="links">
      <Link href="/dashboard">Dashboard</Link>
      <Link href="/billing">Billing</Link>
      {cfg?.auth === "clerk" ? (
        <UserButton />
      ) : (
        <button className="btn ghost sm" onClick={() => { localStorage.removeItem(TOKEN_KEY); location.href = "/login"; }}>Sign out</button>
      )}
    </div>
  );
}

export default function AppShell({ children }: { children: ReactNode }) {
  return (
    <AuthRoot>
      <nav className="nav"><div className="wrap"><Brand /><Right /></div></nav>
      <main className="wrap" style={{ padding: "28px 24px 80px" }}>{children}</main>
    </AuthRoot>
  );
}
