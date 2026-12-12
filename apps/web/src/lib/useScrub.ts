import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { haptic } from "../native";

/**
 * Gráfica táctil: deslizar el dedo (o pasar el mouse) a lo ancho muestra el valor de cada punto,
 * con un toque de vibración al cambiar de punto. Un toque deja el valor a la vista hasta tocar
 * fuera; con el teclado se recorre con las flechas. El desplazamiento vertical de la página sigue
 * funcionando (la gráfica solo toma los gestos horizontales: `touch-action: pan-y` en el CSS).
 *
 * `indexAt` recibe la posición horizontal como fracción del ancho (0 a 1) y devuelve el punto.
 */
export function useScrub<T extends HTMLElement = HTMLDivElement>(
  count: number,
  indexAt: (fx: number) => number,
): {
  index: number | null;
  set(i: number | null): void;
  ref: RefObject<T | null>;
  bind: {
    tabIndex: number;
    onPointerDown(e: PointerEvent<Element>): void;
    onPointerMove(e: PointerEvent<Element>): void;
    onPointerLeave(e: PointerEvent<Element>): void;
    onKeyDown(e: KeyboardEvent<Element>): void;
  };
} {
  const [index, setIndex] = useState<number | null>(null);
  const ref = useRef<T>(null);
  const last = useRef<number | null>(null);
  const toIndex = useRef(indexAt);
  toIndex.current = indexAt;

  const set = (i: number | null) => {
    const v = i === null || count === 0 ? null : Math.max(0, Math.min(count - 1, Math.round(i)));
    if (v === last.current) return;
    last.current = v;
    if (v !== null) haptic(3);
    setIndex(v);
  };
  const at = (e: PointerEvent<Element>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width > 0) set(toIndex.current((e.clientX - r.left) / r.width));
  };

  // Tocar fuera de la gráfica esconde el valor.
  // biome-ignore lint/correctness/useExhaustiveDependencies: se engancha solo mientras hay un valor a la vista
  useEffect(() => {
    if (index === null) return;
    const off = (e: globalThis.PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) set(null);
    };
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [index === null]);

  return {
    index,
    set,
    ref,
    bind: {
      tabIndex: 0,
      onPointerDown: at,
      onPointerMove: (e) => {
        if (e.pointerType === "mouse" || e.buttons) at(e);
      },
      onPointerLeave: (e) => {
        if (e.pointerType === "mouse") set(null);
      },
      onKeyDown: (e) => {
        const cur = last.current;
        const next =
          e.key === "ArrowRight"
            ? (cur ?? -1) + 1
            : e.key === "ArrowLeft"
              ? (cur ?? count) - 1
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? count - 1
                  : e.key === "Escape"
                    ? null
                    : undefined;
        if (next === undefined) return;
        e.preventDefault();
        set(next);
      },
    },
  };
}

/** Posición del globo: al borde izquierdo o derecho se voltea para no salirse. */
export const tipSide = (fx: number) => (fx < 0.18 ? "left" : fx > 0.82 ? "right" : "mid");
