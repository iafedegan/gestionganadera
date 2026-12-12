import {
  Activity,
  Baby,
  Banknote,
  Bell,
  Check,
  Droplet,
  LayoutGrid,
  type LucideIcon,
  Maximize2,
  Milk,
  Minus,
  PawPrint,
  Plus,
  RotateCcw,
  Sparkles,
  Stethoscope,
  Sun,
  TrendingUp,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { DashTile } from "./DashTile";
import { useAnalysis } from "./Prediccion";
import { useProjection } from "./Proyeccion";
import { useHerdData } from "./herdData";
import { num } from "./kit";
import {
  type HomeLayout,
  type PlacedWidget,
  SIZE_LABEL,
  WIDGET,
  type WidgetDef,
  type WidgetKind,
  type WidgetSize,
  addWidget,
  available,
  defaultLayout,
  moveWidget,
  nextSize,
  removeWidget,
  resizeWidget,
  sanitize,
  shortcutModules,
} from "./lib/homeWidgets";
import { MOD_LOOK } from "./lib/moduleLook";
import { MODULES, type ModuleKey } from "./modules";
import { haptic } from "./native";

/**
 * Inicio con widgets, como el iPhone: se deja presionado un widget (o se toca «Widgets») para
 * entrar a editar; ahí se arrastran para ordenarlos, se quitan con «−», se cambia el tamaño y se
 * agregan más desde la galería. Lo escogido se guarda en este dispositivo para cada usuario.
 */

export const WIDGET_ICON: Record<WidgetKind, LucideIcon> = {
  animales: PawPrint,
  leche: Milk,
  "leche-hoy": Droplet,
  prenadas: Baby,
  palpar: Stethoscope,
  plata: Banknote,
  clima: Sun,
  avisos: Bell,
  proyeccion: TrendingUp,
  pronostico: Activity,
  asistente: Sparkles,
  atajo: LayoutGrid,
};

const moduleDef = (k: ModuleKey | undefined) => MODULES.find((m) => m.key === k);

export function widgetTitle(w: PlacedWidget): string {
  return w.kind === "atajo" ? (moduleDef(w.module)?.label ?? "Atajo") : WIDGET[w.kind].title;
}

/* ───────────── Guardado ───────────── */

export function useHomeLayout(
  key: string,
  canSee: (m: ModuleKey) => boolean,
): [HomeLayout, (l: HomeLayout) => void] {
  const read = () => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? sanitize(JSON.parse(raw), canSee) : defaultLayout(canSee);
    } catch {
      return defaultLayout(canSee);
    }
  };
  const [state, setState] = useState<{ key: string; layout: HomeLayout }>(() => ({
    key,
    layout: read(),
  }));
  // Otro usuario u otra ganadería: se lee su propio Inicio.
  const layout = state.key === key ? state.layout : read();
  if (state.key !== key) setState({ key, layout });
  const save = useCallback(
    (l: HomeLayout) => {
      setState({ key, layout: l });
      try {
        localStorage.setItem(key, JSON.stringify(l));
      } catch {
        // Sin espacio o en modo privado: se usa mientras la app esté abierta.
      }
    },
    [key],
  );
  return [layout, save];
}

/* ───────────── Cuadrícula editable ───────────── */

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  let n = el?.parentElement ?? null;
  while (n) {
    const o = getComputedStyle(n).overflowY;
    if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight) return n;
    n = n.parentElement;
  }
  return null;
}

export function WidgetGrid(props: {
  layout: HomeLayout;
  onChange(l: HomeLayout): void;
  editing: boolean;
  onEdit(on: boolean): void;
  render(w: PlacedWidget): ReactNode;
  onAdd(): void;
}) {
  const { layout, onChange, editing } = props;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const drag = useRef<{
    id: string;
    el: HTMLElement;
    off: { x: number; y: number };
    last: { x: number; y: number };
    target: string | null;
    scroller: HTMLElement | null;
  } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const press = useRef<{ t: number; x: number; y: number } | null>(null);
  const swallow = useRef(false);

  const place = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    d.el.style.transform = "";
    const r = d.el.getBoundingClientRect();
    d.el.style.transform = `translate(${d.last.x - d.off.x - r.left}px, ${d.last.y - d.off.y - r.top}px) scale(1.04)`;
  }, []);
  // Tras reordenar, el widget arrastrado sigue bajo el dedo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: se recoloca cada vez que cambia el orden
  useLayoutEffect(() => {
    place();
  }, [layout, place]);

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.t);
    press.current = null;
  };
  const startPress = (e: PointerEvent<HTMLDivElement>) => {
    if (editing || e.button !== 0) return;
    cancelPress();
    const t = window.setTimeout(() => {
      press.current = null;
      swallow.current = true;
      haptic(15);
      props.onEdit(true);
    }, 520);
    press.current = { t, x: e.clientX, y: e.clientY };
  };
  const movePress = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress();
  };

  const grab = (e: PointerEvent<HTMLDivElement>, id: string) => {
    if (e.button !== 0) return;
    const el = e.currentTarget.closest<HTMLElement>(".hw");
    if (!el) return;
    const r = el.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id,
      el,
      off: { x: e.clientX - r.left, y: e.clientY - r.top },
      last: { x: e.clientX, y: e.clientY },
      target: null,
      scroller: scrollParent(el),
    };
    setDragId(id);
    haptic(6);
  };
  const moveGrab = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    d.last = { x: e.clientX, y: e.clientY };
    place();
    const under = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((n) => n.closest<HTMLElement>(".hw"))
      .find((n) => n && n !== d.el);
    const wid = under?.dataset.wid ?? null;
    if (wid && wid !== d.target) {
      const to = layoutRef.current.widgets.findIndex((w) => w.id === wid);
      if (to >= 0) {
        haptic(4);
        onChange(moveWidget(layoutRef.current, d.id, to));
      }
    }
    d.target = wid;
    // Cerca del borde de la pantalla, se desplaza para poder llevarlo más lejos.
    const edge = 72;
    const dy = e.clientY < edge ? -14 : e.clientY > window.innerHeight - edge - 70 ? 14 : 0;
    if (dy) (d.scroller ?? window).scrollBy({ top: dy });
  };
  const drop = () => {
    const d = drag.current;
    if (!d) return;
    d.el.style.transform = "";
    drag.current = null;
    setDragId(null);
  };
  const keyMove = (e: KeyboardEvent<HTMLDivElement>, w: PlacedWidget, i: number) => {
    const step =
      e.key === "ArrowLeft" || e.key === "ArrowUp"
        ? -1
        : e.key === "ArrowRight" || e.key === "ArrowDown"
          ? 1
          : 0;
    if (step) {
      e.preventDefault();
      onChange(moveWidget(layout, w.id, i + step));
      // El foco sigue al widget que se movió.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`.hw[data-wid="${w.id}"] .hw-grab`)?.focus(),
      );
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      onChange(removeWidget(layout, w.id));
    }
  };

  return (
    <div
      className={`dash-grid${editing ? " editing" : ""}${dragId ? " dragging" : ""}`}
      onClickCapture={(e) => {
        // El toque largo que abrió la edición no debe abrir el módulo.
        if (swallow.current) {
          swallow.current = false;
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {layout.widgets.map((w, i) => {
        const title = widgetTitle(w);
        const sizes = WIDGET[w.kind].sizes;
        return (
          <div
            key={w.id}
            data-wid={w.id}
            className={`hw w-${w.size}${dragId === w.id ? " hw-drag" : ""}`}
            style={{ "--i": i } as CSSProperties}
            onPointerDown={startPress}
            onPointerMove={movePress}
            onPointerUp={cancelPress}
            onPointerCancel={cancelPress}
            onPointerLeave={cancelPress}
            onContextMenu={(e) => {
              // Clic derecho o toque largo del navegador: entra a editar, sin menú del sistema.
              e.preventDefault();
              cancelPress();
              if (!editing) props.onEdit(true);
            }}
          >
            <div className="hw-body" inert={editing}>
              {props.render(w)}
            </div>
            {editing && (
              <>
                <div
                  className="hw-grab"
                  role="button"
                  tabIndex={0}
                  aria-roledescription="widget que se puede mover"
                  aria-label={`${title}, ${SIZE_LABEL[w.size].toLowerCase()}. Arrastre o use las flechas para moverlo; Suprimir para quitarlo.`}
                  onPointerDown={(e) => grab(e, w.id)}
                  onPointerMove={moveGrab}
                  onPointerUp={drop}
                  onPointerCancel={drop}
                  onKeyDown={(e) => keyMove(e, w, i)}
                />
                <button
                  type="button"
                  className="hw-del"
                  aria-label={`Quitar ${title}`}
                  onClick={() => {
                    haptic(10);
                    onChange(removeWidget(layout, w.id));
                  }}
                >
                  <Minus size={16} strokeWidth={3} aria-hidden="true" />
                </button>
                {sizes.length > 1 && (
                  <button
                    type="button"
                    className="hw-size"
                    aria-label={`Tamaño de ${title}: ${SIZE_LABEL[w.size]}. Cambiar a ${SIZE_LABEL[nextSize(w)].toLowerCase()}`}
                    onClick={() => {
                      haptic(8);
                      onChange(resizeWidget(layout, w.id, nextSize(w)));
                    }}
                  >
                    <Maximize2 size={15} aria-hidden="true" />
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
      {layout.widgets.length === 0 && (
        <button type="button" className="hw-empty" onClick={props.onAdd}>
          <Plus size={26} aria-hidden="true" />
          <strong>Su Inicio está vacío</strong>
          <span>Toque aquí para agregar widgets</span>
        </button>
      )}
    </div>
  );
}

/* ───────────── Galería para agregar ───────────── */

function SizeChips(props: {
  sizes: readonly WidgetSize[];
  value: WidgetSize;
  onChange(s: WidgetSize): void;
  label: string;
}) {
  if (props.sizes.length < 2) return null;
  return (
    <fieldset className="wg-sizes">
      <legend className="vh">Tamaño de {props.label}</legend>
      {props.sizes.map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={props.value === s}
          className={props.value === s ? "on" : ""}
          onClick={() => props.onChange(s)}
        >
          <span className={`wg-shape sh-${s}`} />
          {SIZE_LABEL[s]}
        </button>
      ))}
    </fieldset>
  );
}

function GalleryRow({ def, onAdd }: { def: WidgetDef; onAdd(size: WidgetSize): void }) {
  const [size, setSize] = useState<WidgetSize>(def.sizes[0] as WidgetSize);
  const Icon = WIDGET_ICON[def.kind];
  return (
    <li className="wg-row">
      <span className={`wg-ic wk-${def.kind}`} aria-hidden="true">
        <Icon size={20} />
      </span>
      <span className="wg-text">
        <strong>{def.title}</strong>
        <small>{def.description}</small>
        <SizeChips sizes={def.sizes} value={size} onChange={setSize} label={def.title} />
      </span>
      <button
        type="button"
        className="wg-add"
        aria-label={`Agregar ${def.title}`}
        onClick={() => onAdd(size)}
      >
        <Plus size={18} aria-hidden="true" />
      </button>
    </li>
  );
}

export function WidgetGallery(props: {
  layout: HomeLayout;
  canSee(m: ModuleKey): boolean;
  onChange(l: HomeLayout): void;
  onClose(): void;
}) {
  const { layout, canSee, onChange } = props;
  const defs = available(layout, canSee);
  const shortcuts = shortcutModules(
    layout,
    MODULES.map((m) => m.key),
    canSee,
  );
  const add = (kind: WidgetKind, size?: WidgetSize, module?: ModuleKey) => {
    haptic(10);
    onChange(addWidget(layout, kind, size, module));
  };
  return createPortal(
    <>
      <button
        type="button"
        className="backdrop"
        aria-label="Cerrar"
        tabIndex={-1}
        onClick={props.onClose}
      />
      <aside className="sheet-panel wg-sheet" aria-label="Agregar widgets">
        <span className="grabber" aria-hidden="true" />
        <header className="wg-head">
          <h2>Widgets</h2>
          <button type="button" className="wg-close" aria-label="Cerrar" onClick={props.onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <p className="wg-lead">
          Escoja lo que quiere ver al abrir la app. Se agrega al final; luego lo arrastra a donde
          quiera.
        </p>

        <h3 className="wg-sec">Del sistema</h3>
        {defs.length === 0 ? (
          <p className="hint">Ya tiene todos los widgets en su Inicio.</p>
        ) : (
          <ul className="wg-list">
            {defs.map((d) => (
              <GalleryRow key={d.kind} def={d} onAdd={(s) => add(d.kind, s)} />
            ))}
          </ul>
        )}

        {shortcuts.length > 0 && (
          <>
            <h3 className="wg-sec">Atajos a sus módulos</h3>
            <div className="wg-apps">
              {shortcuts.map((k) => {
                const m = moduleDef(k);
                if (!m) return null;
                const Icon = m.icon;
                return (
                  <button
                    key={k}
                    type="button"
                    className="wg-app"
                    aria-label={`Agregar atajo a ${m.label}`}
                    onClick={() => add("atajo", "s", k)}
                  >
                    <span
                      className={`ios-ico mt-${MOD_LOOK[k]?.[0] ?? "verde"}`}
                      aria-hidden="true"
                    >
                      <Icon size={20} />
                    </span>
                    <span>{m.short}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        <h3 className="wg-sec">Arriba de los widgets</h3>
        <label className="wg-switch">
          <span>
            <strong>Estado general</strong>
            <small>La barra de «van bien» y «por revisar»</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-checked={layout.health}
            checked={layout.health}
            onChange={(e) => onChange({ ...layout, health: e.target.checked })}
          />
        </label>

        <button
          type="button"
          className="btn btn-ghost btn-block wg-reset"
          onClick={() => {
            onChange(defaultLayout(canSee));
            props.onClose();
          }}
        >
          <RotateCcw size={16} aria-hidden="true" /> Volver al Inicio de siempre
        </button>
        <button type="button" className="btn btn-primary btn-block" onClick={props.onClose}>
          <Check size={18} aria-hidden="true" /> Listo
        </button>
      </aside>
    </>,
    document.body,
  );
}

/* ───────────── Widgets nuevos ───────────── */

const L = (v: number) => `${num(Math.round(v), 0)} L`;
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const shortDate = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** Lo que viene: partos de 90 días y lo próximo de la agenda. */
export function ProjectionWidget({ size, onOpen }: { size: WidgetSize; onOpen(): void }) {
  const herd = useHerdData();
  const { p, items } = useProjection(herd);
  const next = items[0];
  const list = items.slice(0, size === "l" ? 6 : 3);
  const possible = Math.round(p.births.possible90);
  return (
    <DashTile
      icon={TrendingUp}
      tone="azul"
      label="Lo que viene"
      value={num(p.births.next90, 0)}
      note={
        size === "s"
          ? next
            ? next.title
            : "Nada en 30 días"
          : `Partos en 90 días${possible > 0 ? ` y unos ${possible} posibles` : ""}`
      }
      extra={
        size !== "s" && list.length > 0 ? (
          <ul className="dt-list">
            {list.map((it) => (
              <li key={`${it.date}-${it.title}`} className={`dl-${it.tone}`}>
                <span>{it.title}</span>
                <small>{shortDate(it.date)}</small>
              </li>
            ))}
          </ul>
        ) : undefined
      }
      state={items.some((it) => it.tone === "rojo") ? "warn" : "none"}
      onClick={onOpen}
    />
  );
}

/** Pronóstico del modelo de leche (el mismo número de la pantalla de Proyección). */
export function ForecastWidget({ size, onOpen }: { size: WidgetSize; onOpen(): void }) {
  const herd = useHerdData();
  const { a } = useAnalysis(herd);
  const m = a?.milk;
  const down = m ? m.cows.filter((c) => c.anomaly) : [];
  return (
    <DashTile
      icon={Activity}
      tone="azul"
      label="Leche 30 días"
      value={m?.cows.length ? L(m.herd.next30) : "—"}
      loading={!a && herd.real}
      note={
        !m?.cows.length
          ? "Sin ordeños recientes para pronosticar"
          : down.length
            ? `${down.length} ${down.length === 1 ? "vaca bajó" : "vacas bajaron"}`
            : `Entre ${L(m.herd.low30)} y ${L(m.herd.high30)}`
      }
      extra={
        size !== "s" && down.length > 0 ? (
          <ul className="dt-list">
            {down.slice(0, 3).map((c) => (
              <li key={c.tag} className="dl-rojo">
                <span>{c.tag} da menos de lo esperado</span>
                <small>{num(c.expectedToday, 1)} L</small>
              </li>
            ))}
          </ul>
        ) : undefined
      }
      state={!m?.cows.length ? "none" : down.length ? "warn" : "ok"}
      onClick={onOpen}
    />
  );
}

/** Atajo a un módulo: el ícono de la app y su nombre, como en la pantalla del iPhone. */
export function ShortcutWidget({ module, onOpen }: { module: ModuleKey; onOpen(): void }) {
  const m = moduleDef(module);
  if (!m) return null;
  const Icon = m.icon;
  return (
    <button
      type="button"
      className="dash-tile dt-app"
      onClick={() => {
        haptic(8);
        onOpen();
      }}
    >
      <span className={`ios-ico mt-${MOD_LOOK[module]?.[0] ?? "verde"}`} aria-hidden="true">
        <Icon size={26} />
      </span>
      <strong>{m.label}</strong>
      <small>{MOD_LOOK[module]?.[1]}</small>
    </button>
  );
}

export function AssistantWidget({ size, onAsk }: { size: WidgetSize; onAsk(): void }) {
  return (
    <button
      type="button"
      className={`dash-tile dt-ask-w${size === "m" ? " wide" : ""}`}
      onClick={() => {
        haptic(8);
        onAsk();
      }}
    >
      <span className="dta-ic" aria-hidden="true">
        <Sparkles size={22} />
      </span>
      <strong>Pregúntele a su finca</strong>
      <small>
        {size === "m" ? "«¿Qué vacas están por parir?» · «¿Cuánta leche dio ayer?»" : "Con IA"}
      </small>
    </button>
  );
}
