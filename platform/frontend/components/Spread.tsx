"use client";
import { useEffect, useRef } from "react";

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => (v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2);

export default function Spread() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const span = r.height - window.innerHeight;
      const p = span > 0 ? clamp(-r.top / span) : 1;
      el.style.setProperty("--s", ease(clamp(p / 0.6)).toFixed(4));
      el.style.setProperty("--m", ease(clamp((p - 0.45) / 0.35)).toFixed(4));
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => { window.removeEventListener("scroll", on); window.removeEventListener("resize", on); cancelAnimationFrame(raf); };
  }, []);
  return (
    <section className="spread" ref={ref}>
      <div className="stage">
        <img className="shot shot-a" src="/media/late-night-clinic.jpg" alt="A medical clinic at night with one office light still on and a biller at work" />
        <img className="shot shot-b" src="/media/lights-off-clinic.jpg" alt="The same clinic at sunset with every light off" />
        <div className="msg">
          <h2>Two more <span className="metal">medical assistants.</span></h2>
          <p>And the lights go off at five.</p>
        </div>
      </div>
    </section>
  );
}
