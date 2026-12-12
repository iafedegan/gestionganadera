import type { LucideIcon } from "lucide-react";
import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { haptic } from "./native";

/**
 * Fila con acciones escondidas, como en Mail del iPhone: se desliza a la izquierda y aparecen
 * botones (anotar ordeño, pesaje…). Al soltar pasada la mitad se queda abierta; un toque fuera o
 * en la fila la cierra. El desplazamiento vertical de la lista sigue funcionando.
 */

export interface SwipeAction {
  label: string;
  icon: LucideIcon;
  tone: "azul" | "verde" | "ambar" | "rojo" | "gris";
  run(): void;
}

const SLOT = 78;
const OPEN = "gg-swipe-open";

export function SwipeActions({
  actions,
  children,
}: {
  actions: SwipeAction[];
  children: ReactNode;
}) {
  const id = useId();
  const width = SLOT * actions.length;
  const [x, setX] = useState(0);
  const [drag, setDrag] = useState(false);
  const ref = useRef<HTMLLIElement>(null);
  const st = useRef<{ x0: number; y0: number; base: number; dir: "h" | "v" | null } | null>(null);
  const moved = useRef(false);
  const open = x !== 0;

  // Solo una fila abierta a la vez; un toque fuera la cierra.
  useEffect(() => {
    const other = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id) setX(0);
    };
    window.addEventListener(OPEN, other);
    return () => window.removeEventListener(OPEN, other);
  }, [id]);
  useEffect(() => {
    if (!open) return;
    const off = (e: globalThis.PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setX(0);
    };
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [open]);

  if (actions.length === 0) return <li>{children}</li>;

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    st.current = { x0: e.clientX, y0: e.clientY, base: x, dir: null };
    moved.current = false;
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const s = st.current;
    if (!s) return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    if (!s.dir) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        s.dir = "h";
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(true);
      } else if (Math.abs(dy) > 8) {
        st.current = null;
        return;
      } else return;
    }
    moved.current = true;
    // Más allá de los botones se frena, como un resorte.
    let nx = Math.min(0, s.base + dx);
    if (nx < -width) nx = -width - (-width - nx) * 0.3;
    setX(nx);
  };
  const up = () => {
    const s = st.current;
    st.current = null;
    setDrag(false);
    if (!s || s.dir !== "h") return;
    if (x < -width / 2) {
      if (s.base === 0) haptic(8);
      setX(-width);
      window.dispatchEvent(new CustomEvent(OPEN, { detail: id }));
    } else setX(0);
  };
  const click = (e: MouseEvent) => {
    // Lo que fue un deslizamiento, o un toque con la fila abierta, no abre el animal.
    if (moved.current || open) {
      e.preventDefault();
      e.stopPropagation();
      moved.current = false;
      if (open) setX(0);
    }
  };

  return (
    <li ref={ref} className={x !== 0 || drag ? "sa-row on" : "sa-row"}>
      <div className="sa-actions" style={{ width }} aria-hidden={!open}>
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className={`sa-btn t-${a.tone}`}
            tabIndex={open ? 0 : -1}
            onClick={() => {
              haptic(10);
              setX(0);
              a.run();
            }}
          >
            <a.icon size={20} aria-hidden="true" />
            <span>{a.label}</span>
          </button>
        ))}
      </div>
      <div
        className={drag ? "sa-front dragging" : "sa-front"}
        style={{ transform: `translateX(${x}px)` }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClickCapture={click}
      >
        {children}
      </div>
    </li>
  );
}
