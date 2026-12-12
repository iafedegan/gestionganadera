import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { haptic, isIOS, isStandalone } from "./native";

/**
 * Volver deslizando desde el borde izquierdo, como en el iPhone. Solo en la app instalada en
 * iPhone, donde el sistema no lo hace; en Safari y en Android ya existe el gesto del sistema (que
 * llega como «atrás» del navegador). Al soltar pasado el umbral, se va a la pantalla anterior.
 */
const EDGE = 24;
const GOAL = 90;

export function EdgeBack({ canGoBack }: { canGoBack: boolean }) {
  const [dx, setDx] = useState<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const passed = useRef(false);
  const enabled = canGoBack && isIOS() && isStandalone();

  useEffect(() => {
    if (!enabled) return;
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || e.touches.length > 1 || t.clientX > EDGE) return;
      if (document.querySelector("dialog[open], .backdrop")) return;
      start.current = { x: t.clientX, y: t.clientY };
      passed.current = false;
    };
    const move = (e: TouchEvent) => {
      const s = start.current;
      const t = e.touches[0];
      if (!s || !t) return;
      const x = t.clientX - s.x;
      const y = t.clientY - s.y;
      // Si el gesto es vertical, es para desplazarse: se suelta.
      if (Math.abs(y) > 40 && Math.abs(y) > x) {
        start.current = null;
        setDx(null);
        return;
      }
      const d = Math.max(0, x);
      if (d >= GOAL !== passed.current) {
        passed.current = d >= GOAL;
        if (passed.current) haptic(8);
      }
      setDx(d);
    };
    const up = () => {
      if (!start.current) return;
      start.current = null;
      setDx(null);
      if (passed.current) history.back();
    };
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", up);
    window.addEventListener("touchcancel", up);
    return () => {
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
    };
  }, [enabled]);

  if (dx === null || dx < 6) return null;
  const p = Math.min(1, dx / GOAL);
  return (
    <div
      className={`edge-back${p >= 1 ? " ready" : ""}`}
      style={{
        transform: `translate(${Math.min(dx, GOAL + 20) * 0.6 - 44}px, -50%) scale(${0.7 + p * 0.3})`,
        opacity: p,
      }}
      aria-hidden="true"
    >
      <ChevronLeft size={24} />
    </div>
  );
}
