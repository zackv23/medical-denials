"use client";
import { ClerkProvider, useAuth } from "@clerk/react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getConfig, setTokenGetter, type Config } from "@/lib/api";

const Ctx = createContext<Config | null>(null);
export const useConfig = () => useContext(Ctx);

export const clerkAppearance = {
  variables: {
    colorPrimary: "#b46cff",
    colorBackground: "#140f22",
    colorForeground: "#f1ecfb",
    colorText: "#f1ecfb",
    colorMutedForeground: "#a99cc4",
    colorTextSecondary: "#a99cc4",
    colorInput: "#0e0a19",
    colorInputBackground: "#0e0a19",
    colorInputForeground: "#f1ecfb",
    colorInputText: "#f1ecfb",
    colorNeutral: "#f1ecfb",
    borderRadius: "12px",
  },
} as Record<string, unknown>;

function TokenBridge({ children }: { children: ReactNode }) {
  const { getToken, isLoaded } = useAuth();
  useEffect(() => {
    setTokenGetter(() => getToken());
    return () => setTokenGetter(null);
  }, [getToken]);
  if (!isLoaded) return <div className="wrap" style={{ padding: 60 }}><span className="spin" /></div>;
  return <>{children}</>;
}

export default function AuthRoot({ children }: { children: ReactNode }) {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    getConfig().then(setCfg).catch((e) => setErr(String(e.message || e)));
  }, []);
  if (err) return <div className="wrap" style={{ padding: 60 }}><div className="err">{err}</div></div>;
  if (!cfg) return <div className="wrap" style={{ padding: 60 }}><span className="spin" /></div>;
  if (cfg.clerk_publishable_key) {
    return (
      <Ctx.Provider value={cfg}>
        <ClerkProvider publishableKey={cfg.clerk_publishable_key} appearance={clerkAppearance as never} signInUrl="/login" signUpUrl="/signup" afterSignOutUrl="/">
          <TokenBridge>{children}</TokenBridge>
        </ClerkProvider>
      </Ctx.Provider>
    );
  }
  return <Ctx.Provider value={cfg}>{children}</Ctx.Provider>;
}
