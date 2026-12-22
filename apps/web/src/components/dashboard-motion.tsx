"use client";
import { useLocale } from "../lib/i18n/provider";

import { useEffect, useRef, useState, type RefObject } from "react";
import { interpolateCents } from "../lib/dashboard-interaction-model";


// Draw only real changes in the simulated account state; never invent a balance.
// The screen-reader value is always the exact amount, not an animation frame.
export function AnimatedEuro({ cents, className }: { cents: number; className?: string }) {
  const {eur}=useLocale();
  const [display, setDisplay] = useState(cents);
  const drawn = useRef(cents);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const finish = () => {
      window.cancelAnimationFrame(frame);
      drawn.current = cents;
      setDisplay(cents);
    };
    const start = drawn.current;
    if (motion.matches || start === cents) {
      finish();
      return;
    }
    const began = performance.now();
    const duration = 320;
    const tick = (now: number) => {
      const progress = Math.max(0, Math.min(1, (now - began) / duration));
      drawn.current = interpolateCents(start, cents, progress);
      setDisplay(drawn.current);
      if (progress < 1) frame = window.requestAnimationFrame(tick);
      else finish();
    };
    const onPreferenceChange = () => { if (motion.matches) finish(); };
    motion.addEventListener("change", onPreferenceChange);
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      motion.removeEventListener("change", onPreferenceChange);
    };
  }, [cents]);

  return (
    <span className={className}>
      <span aria-hidden="true" className="motion-amount">{eur(display)}</span>
      <span className="dashboard-visually-hidden">{eur(cents)}</span>
    </span>
  );
}

// The pointer controls a local surface highlight without causing React re-renders.
// Delegation handles all banking modules with one listener and one frame at a time.
export function useDashboardMotion(root: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    let active: HTMLElement | null = null;
    let frame = 0;
    let point: { panel: HTMLElement; x: number; y: number } | null = null;

    function clear() {
      if (active) {
        delete active.dataset.surfaceMotion;
        active.style.removeProperty("--surface-x");
        active.style.removeProperty("--surface-y");
      }
      active = null;
      point = null;
      window.cancelAnimationFrame(frame);
      frame = 0;
    }

    function update() {
      frame = 0;
      if (!point) return;
      const { panel, x, y } = point;
      if (motion.matches || !finePointer.matches || !element?.contains(panel)) {
        clear();
        return;
      }
      const rect = panel.getBoundingClientRect();
      if (!rect.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
        clear();
        return;
      }
      panel.style.setProperty("--surface-x", ((x - rect.left) / rect.width * 100).toFixed(1) + "%");
      panel.style.setProperty("--surface-y", ((y - rect.top) / rect.height * 100).toFixed(1) + "%");
      panel.dataset.surfaceMotion = "active";
    }

    function move(event: PointerEvent) {
      if (event.pointerType !== "mouse" || motion.matches || !finePointer.matches || !(event.target instanceof Element)) {
        clear();
        return;
      }
      const panel = event.target.closest<HTMLElement>(".bank-tool,.service-card,.benefit-card");
      if (!panel || !element?.contains(panel)) {
        clear();
        return;
      }
      if (active !== panel) {
        clear();
        active = panel;
      }
      point = { panel, x: event.clientX, y: event.clientY };
      if (!frame) frame = window.requestAnimationFrame(update);
    }

    element.addEventListener("pointermove", move, { passive: true });
    element.addEventListener("pointerleave", clear);
    element.addEventListener("pointercancel", clear);
    window.addEventListener("blur", clear);
    window.addEventListener("scroll", clear, { passive: true });
    motion.addEventListener("change", clear);
    finePointer.addEventListener("change", clear);
    return () => {
      clear();
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerleave", clear);
      element.removeEventListener("pointercancel", clear);
      window.removeEventListener("blur", clear);
      window.removeEventListener("scroll", clear);
      motion.removeEventListener("change", clear);
      finePointer.removeEventListener("change", clear);
    };
  }, [root]);
}
