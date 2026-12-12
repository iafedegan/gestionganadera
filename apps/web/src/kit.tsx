import { Check, ChevronDown, Search } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { VoiceAssistant } from "./VoiceAssistant";
import { CardHead } from "./components";
import { takePrefill } from "./lib/intent";
import { dataScope, demoOnly, seedFor } from "./lib/scope";
import { tipSide, useScrub } from "./lib/useScrub";
import { haptic } from "./native";

export { demoOnly, isDemoOrg, isDemoScope, setDataScope } from "./lib/scope";
import type { VoiceField } from "./lib/voice";

/* ───────────── Utilidades de fecha y número ───────────── */

export const DAY = 864e5;
export const today = () => new Date(new Date().toDateString());
export const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const ago = (days: number) => iso(new Date(today().getTime() - days * DAY));
export const addDays = (s: string, n: number) =>
  iso(new Date(new Date(`${s}T12:00:00`).getTime() + n * DAY));
export const daysBetween = (a: string, b: string) =>
  Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / DAY);
export const daysFromNow = (s: string) => daysBetween(iso(today()), s);
export const fmtDate = (s: string) =>
  new Date(`${s}T12:00:00`).toLocaleDateString("es-CO", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
  });
export const money = (n: number) => `$ ${Math.round(n).toLocaleString("es-CO")}`;
export const moneyM = (n: number) =>
  Math.abs(n) >= 1e6
    ? `$ ${(n / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })} M`
    : money(n);
export const num = (n: number, d = 1) => n.toLocaleString("es-CO", { maximumFractionDigits: d });

export type Tone = "verde" | "azul" | "ambar" | "violeta" | "rojo" | "gris";
export const COLOR: Record<Tone, string> = {
  verde: "#1f7a4d",
  azul: "#0f6bc4",
  ambar: "#c98a12",
  violeta: "#7a5bb5",
  rojo: "#c0392b",
  gris: "#7b857f",
};

/* ───────────── Almacenamiento del prototipo ───────────── */

export function useStore<T>(key: string, seed: T[]): [T[], (r: T) => void, () => void] {
  const storeKey = `gg.kit.${dataScope.org}.${key}`;
  const [extra, setExtra] = useState<T[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(storeKey) ?? "[]") as T[];
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  const persist = (v: T[]) => {
    try {
      localStorage.setItem(storeKey, JSON.stringify(v));
    } catch {
      /* sin almacenamiento */
    }
  };
  return [
    [...extra, ...demoOnly(seedFor(key, seed))],
    (r) =>
      setExtra((p) => {
        const n = [r, ...p];
        persist(n);
        return n;
      }),
    () => {
      setExtra([]);
      persist([]);
    },
  ];
}

/* ───────────── Estructura ───────────── */

export function Tabs<K extends string>(props: {
  tabs: { key: K; label: string; badge?: number | string | undefined }[];
  value: K;
  onChange(k: K): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [picking, setPicking] = useState(false);
  // La pestaña activa siempre queda a la vista en la barra desplazable.
  // biome-ignore lint/correctness/useExhaustiveDependencies: se recalcula al cambiar de pestaña
  useEffect(() => {
    const bar = ref.current;
    const on = bar?.querySelector<HTMLElement>(".kit-tab.on");
    if (bar && on)
      bar.scrollTo({
        left: on.offsetLeft - bar.clientWidth / 2 + on.offsetWidth / 2,
        behavior: "smooth",
      });
  }, [props.value]);
  const current = props.tabs.find((t) => t.key === props.value) ?? props.tabs[0];
  const latest = useRef(props);
  latest.current = props;

  // Deslizar a la izquierda o a la derecha sobre la pantalla cambia de sección (en celular).
  useEffect(() => {
    const page = ref.current?.closest<HTMLElement>(".page");
    if (!page) return;
    let s: { x: number; y: number; t: number } | null = null;
    const busy = (el: Element | null) => {
      if (!el) return true;
      if (
        el.closest(
          "input, textarea, select, button.kl-btn, .scrub, .kit-bars, .ptable-wrap, .kit-tabs, .swipe, .sa-row, [data-noswipe], dialog, .sheet-panel, .leaflet-container",
        )
      )
        return true;
      // Lo que ya se desplaza de lado (tiras, tablas anchas) se queda con el gesto.
      for (let n: Element | null = el; n && n !== page; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 4) {
          const o = getComputedStyle(n).overflowX;
          if (o === "auto" || o === "scroll") return true;
        }
      }
      return false;
    };
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      s =
        t && e.touches.length === 1 && t.clientX > 28 && !busy(e.target as Element)
          ? { x: t.clientX, y: t.clientY, t: Date.now() }
          : null;
    };
    const up = (e: TouchEvent) => {
      const st = s;
      s = null;
      const t = e.changedTouches[0];
      if (!st || !t) return;
      const dx = t.clientX - st.x;
      const dy = t.clientY - st.y;
      if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.5 || Date.now() - st.t > 700) return;
      const { tabs, value, onChange } = latest.current;
      const i = tabs.findIndex((x) => x.key === value);
      const next = tabs[i + (dx < 0 ? 1 : -1)];
      if (!next) return;
      haptic(6);
      page.dataset.slide = dx < 0 ? "next" : "prev";
      window.setTimeout(() => delete page.dataset.slide, 360);
      onChange(next.key);
    };
    page.addEventListener("touchstart", down, { passive: true });
    page.addEventListener("touchend", up, { passive: true });
    return () => {
      page.removeEventListener("touchstart", down);
      page.removeEventListener("touchend", up);
    };
  }, []);

  return (
    <>
      <div className="kit-tabs" role="tablist" ref={ref}>
        {props.tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={t.key === props.value}
            className={t.key === props.value ? "kit-tab on" : "kit-tab"}
            onClick={() => {
              if (t.key !== props.value) haptic(4);
              props.onChange(t.key);
            }}
          >
            {t.label}
            {t.badge !== undefined && <span className="kit-badge">{t.badge}</span>}
          </button>
        ))}
      </div>

      {/* En celular: un solo botón con la sección actual; las demás se eligen en una lista. */}
      <button
        type="button"
        className="kit-tabpick"
        aria-haspopup="dialog"
        onClick={() => setPicking(true)}
      >
        <span className="ktp-label">Sección</span>
        <span className="ktp-value">
          {current?.label}
          {current?.badge !== undefined && <span className="kit-badge">{current.badge}</span>}
        </span>
        <span className="ktp-more">
          {props.tabs.length} secciones <ChevronDown size={18} aria-hidden="true" />
        </span>
        {props.tabs.length <= 10 && (
          <span className="ktp-dots" aria-hidden="true">
            {props.tabs.map((t) => (
              <i key={t.key} className={t.key === props.value ? "on" : ""} />
            ))}
          </span>
        )}
      </button>
      {picking && (
        <>
          <button
            type="button"
            className="backdrop"
            aria-label="Cerrar"
            tabIndex={-1}
            onClick={() => setPicking(false)}
          />
          <dialog open className="sheet-panel kit-tabsheet" aria-label="Elegir sección">
            <span className="grabber" aria-hidden="true" />
            <h2>Ir a la sección</h2>
            <ul>
              {props.tabs.map((t) => {
                const on = t.key === props.value;
                return (
                  <li key={t.key}>
                    <button
                      type="button"
                      className={on ? "kts-row on" : "kts-row"}
                      aria-current={on ? "true" : undefined}
                      onClick={() => {
                        props.onChange(t.key);
                        setPicking(false);
                      }}
                    >
                      <span>{t.label}</span>
                      {t.badge !== undefined && <span className="kit-badge">{t.badge}</span>}
                      {on && <Check size={20} aria-hidden="true" className="kts-check" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </dialog>
        </>
      )}
    </>
  );
}

export type SpeciesF = "todos" | "bovino" | "bufalino";
export function SpeciesFilter(props: { value: SpeciesF; onChange(v: SpeciesF): void }) {
  const opts: [SpeciesF, string][] = [
    ["todos", "Todo el hato"],
    ["bovino", "Bovinos"],
    ["bufalino", "Bufalinos"],
  ];
  return (
    // biome-ignore lint/a11y/useSemanticElements: grupo de botones segmentados
    <div className="kit-seg" role="group" aria-label="Especie">
      {opts.map(([v, l]) => (
        <button
          key={v}
          type="button"
          aria-pressed={props.value === v}
          className={props.value === v ? "on" : ""}
          onClick={() => props.onChange(v)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export function Panel(props: {
  title: string;
  sub?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <article className={props.wide ? "card kit-panel wide" : "card kit-panel"}>
      <CardHead
        icon={props.icon ?? <span className="ch-none" aria-hidden="true" />}
        title={props.title}
        {...(props.sub ? { sub: props.sub } : {})}
        {...(props.action ? { action: props.action } : {})}
      />
      {props.children}
    </article>
  );
}

const NUM = /^(\D*?)(-?\d{1,3}(?:\.\d{3})+(?:,\d+)?|-?\d+(?:,\d+)?)(.*)$/s;

/**
 * Cifra con texto («12.255 L», «$ 7,3 M», «21 %») que corre desde la anterior hasta la nueva, para
 * que se note cuando cambia. Sin movimiento si el teléfono pide reducirlo.
 */
export function AnimatedText({ text }: { text: string }) {
  const m = NUM.exec(text);
  const raw = m?.[2] ?? "";
  const target = m ? Number(raw.replace(/\./g, "").replace(",", ".")) : Number.NaN;
  const dec = raw.includes(",") ? (raw.split(",")[1]?.length ?? 0) : 0;
  const reduced =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [v, setV] = useState(() => (reduced ? target : 0));
  const from = useRef(0);
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    if (reduced) {
      setV(target);
      from.current = target;
      return;
    }
    const a = from.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 700);
      const cur = a + (target - a) * (1 - (1 - p) ** 3);
      setV(cur);
      from.current = cur;
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, reduced]);
  if (!m || !Number.isFinite(target)) return <>{text}</>;
  const shown = v.toLocaleString("es-CO", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
  return (
    <>
      {m[1]}
      {shown}
      {m[3]}
    </>
  );
}

export function Stat(props: {
  label: string;
  value: ReactNode;
  meta?: string;
  tone?: Tone;
  icon?: ReactNode;
  goal?: string;
}) {
  return (
    <article className={`kit-stat t-${props.tone ?? "verde"}`}>
      <div className="ks-top">
        {props.icon && <span className="ks-icon">{props.icon}</span>}
        <span className="ks-label">{props.label}</span>
      </div>
      <strong className="ks-value">
        {typeof props.value === "string" ? <AnimatedText text={props.value} /> : props.value}
      </strong>
      {props.meta && <small className="ks-meta">{props.meta}</small>}
      {props.goal && <span className="ks-goal">Meta {props.goal}</span>}
    </article>
  );
}

export function Badge({ tone = "gris", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`kbadge b-${tone}`}>{children}</span>;
}

export interface AlertItem {
  tone: Tone;
  title: string;
  text: string;
  action?: { label: string; run(): void };
}
export function Alerts({ items, empty }: { items: AlertItem[]; empty?: string }) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return <p className="hint">{empty ?? "Sin alertas por ahora."}</p>;
  // Las tres primeras bastan para saber qué hacer; el resto, a un toque.
  const LIMIT = 3;
  const shown = all || items.length <= LIMIT + 1 ? items : items.slice(0, LIMIT);
  return (
    <>
      <ul className="kit-alerts">
        {shown.map((a, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lista derivada sin identificador
          <li key={i} className={`al-${a.tone}`}>
            <span className="al-dot" />
            <span className="al-text">
              <strong>{a.title}</strong>
              <small>{a.text}</small>
            </span>
            {a.action && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={a.action.run}>
                {a.action.label}
              </button>
            )}
          </li>
        ))}
      </ul>
      {shown.length < items.length && (
        <button
          type="button"
          className="btn btn-ghost btn-sm kit-alerts-more"
          onClick={() => setAll(true)}
        >
          Ver {items.length - shown.length} más
        </button>
      )}
    </>
  );
}

export function Progress(props: {
  value: number;
  max?: number;
  tone?: Tone;
  label?: string;
  right?: string;
}) {
  const pct = Math.max(0, Math.min(100, (props.value / (props.max ?? 100)) * 100));
  return (
    <div className="kit-progress">
      {(props.label || props.right) && (
        <div className="kp-top">
          <span>{props.label}</span>
          <span>{props.right ?? `${Math.round(pct)} %`}</span>
        </div>
      )}
      <div className="kp-track">
        <span style={{ width: `${pct}%`, background: COLOR[props.tone ?? "verde"] }} />
      </div>
    </div>
  );
}

export function Timeline({
  items,
}: { items: { date: string; title: string; text?: string; tone?: Tone }[] }) {
  if (items.length === 0) return <p className="hint">Sin eventos registrados.</p>;
  return (
    <ol className="kit-timeline">
      {items.map((e, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: línea de tiempo derivada
        <li key={i}>
          <span className="tl-dot" style={{ background: COLOR[e.tone ?? "verde"] }} />
          <div>
            <strong>{e.title}</strong>
            <small>
              {fmtDate(e.date)}
              {e.text ? ` · ${e.text}` : ""}
            </small>
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ───────────── Tabla con búsqueda y orden ───────────── */

export interface Col<T> {
  key: string;
  label: string;
  render?(r: T): ReactNode;
  sort?(r: T): string | number;
  align?: "right";
}
export function DataTable<T>(props: {
  cols: Col<T>[];
  rows: T[];
  search?: (r: T) => string;
  placeholder?: string;
  empty?: string;
  onRow?(r: T): void;
  toolbar?: ReactNode;
  pageSize?: number;
}) {
  const [q, setQ] = useState("");
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [dir, setDir] = useState<1 | -1>(1);
  const [limit, setLimit] = useState(props.pageSize ?? 12);
  const rows = useMemo(() => {
    let r = props.rows;
    if (q && props.search) {
      const s = q.toLowerCase();
      const f = props.search;
      r = r.filter((x) => f(x).toLowerCase().includes(s));
    }
    const col = props.cols.find((c) => c.key === sortKey);
    if (col?.sort) {
      const g = col.sort;
      r = [...r].sort((a, b) => {
        const x = g(a);
        const y = g(b);
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
    }
    return r;
  }, [props.rows, props.cols, props.search, q, sortKey, dir]);
  return (
    <div className="kit-table">
      {(props.search || props.toolbar) && (
        <div className="kt-bar">
          {props.search && (
            <label className="kt-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                value={q}
                placeholder={props.placeholder ?? "Buscar…"}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Buscar"
              />
            </label>
          )}
          {props.toolbar}
        </div>
      )}
      <div className="ptable-wrap">
        <table className="ptable">
          <thead>
            <tr>
              {props.cols.map((c) => (
                <th key={c.key} scope="col" className={c.align === "right" ? "r" : ""}>
                  {c.sort ? (
                    <button
                      type="button"
                      className="th-sort"
                      onClick={() => {
                        if (sortKey === c.key) setDir((d) => (d === 1 ? -1 : 1));
                        else {
                          setSortKey(c.key);
                          setDir(1);
                        }
                      }}
                    >
                      {c.label}
                      {sortKey === c.key ? (dir === 1 ? " ↑" : " ↓") : ""}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((r, i) => (
              <tr
                // biome-ignore lint/suspicious/noArrayIndexKey: filas derivadas sin identificador
                key={i}
                className={props.onRow ? "clickable" : ""}
                {...(props.onRow
                  ? {
                      onClick: () => props.onRow?.(r),
                      onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && props.onRow?.(r),
                      tabIndex: 0,
                    }
                  : {})}
              >
                {props.cols.map((c) => (
                  <td key={c.key} data-label={c.label} className={c.align === "right" ? "r" : ""}>
                    {c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? "—")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="hint">{props.empty ?? "Sin resultados."}</p>}
      </div>
      {rows.length > limit && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setLimit((l) => l + 12)}
        >
          Ver más ({rows.length - limit})
        </button>
      )}
    </div>
  );
}

/* ───────────── Formulario en diálogo, con vista previa en vivo ───────────── */

export interface FField {
  name: string;
  label: string;
  type: "text" | "number" | "date" | "select" | "textarea";
  options?: string[];
  placeholder?: string;
  value?: string;
  /** Al dictar: mayúsculas y cifras, para aretes y códigos. */
  spokenAsTag?: boolean;
  step?: string;
  required?: boolean;
  help?: string;
}
export function FormDialog(props: {
  open: boolean;
  title: string;
  sub?: string;
  fields: FField[];
  submitLabel?: string;
  /** Revisión por voz con los datos de la finca: lo que no cuadre se avisa antes de guardar. */
  voiceReview?(v: Record<string, string>): string | null;
  preview?(v: Record<string, string>): ReactNode;
  onSubmit(v: Record<string, string>): void;
  onClose(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Lo que llega listo desde la ficha rápida del animal (el arete), si el campo lo admite.
  const pf = useRef<Record<string, string>>({});
  const init = () =>
    Object.fromEntries(
      props.fields.map((f) => {
        const p = pf.current[f.name];
        const ok = p !== undefined && (f.type !== "select" || (f.options ?? []).includes(p));
        return [
          f.name,
          ok ? p : (f.value ?? (f.type === "date" ? iso(today()) : (f.options?.[0] ?? ""))),
        ];
      }),
    );
  const [vals, setVals] = useState<Record<string, string>>(init);
  const [voiceField, setVoiceField] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const voiceFields: VoiceField[] = props.fields.map((f) => ({
    name: f.name,
    label: f.label,
    type: f.spokenAsTag ? ("tag" as const) : f.type,
    ...(f.options ? { choices: f.options.map((o) => ({ value: o, label: o })) } : {}),
    // Las notas nunca son obligatorias; el resto sigue la misma regla del formulario.
    required: f.type === "textarea" ? false : f.required !== false,
  }));
  // biome-ignore lint/correctness/useExhaustiveDependencies: se reinicia solo al abrir
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) {
      pf.current = takePrefill();
      setVals(init());
      d.showModal();
      // En pantallas táctiles no se deja marcado el botón de cerrar al abrir.
      if (matchMedia("(pointer: coarse)").matches)
        (document.activeElement as HTMLElement | null)?.blur();
    }
    if (!props.open && d.open) d.close();
  }, [props.open]);
  return (
    <dialog
      ref={ref}
      className="dialog dialog-form"
      onClose={props.onClose}
      aria-labelledby="kf-title"
    >
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          props.onSubmit(vals);
        }}
      >
        <header className="dialog-head">
          <button type="button" className="icon-btn" aria-label="Cerrar" onClick={props.onClose}>
            ✕
          </button>
          <h2 id="kf-title">{props.title}</h2>
        </header>
        <div className="dialog-body">
          <section className="fsec">
            {props.sub && <p className="hint">{props.sub}</p>}
            {props.open && (
              <VoiceAssistant
                {...(props.voiceReview ? { review: props.voiceReview } : {})}
                fields={voiceFields}
                values={vals}
                onChange={(name, value) => {
                  setVals((p) => ({ ...p, [name]: value }));
                  return undefined;
                }}
                onActive={setVoiceField}
                onConfirm={() => formRef.current?.requestSubmit()}
              />
            )}
            <div className="kf-grid">
              {props.fields.map((f) => (
                <label
                  key={f.name}
                  htmlFor={`kf-${f.name}`}
                  className={[
                    f.type === "textarea" ? "span2" : "",
                    voiceField === f.name ? "voice-field" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {f.label}
                  {f.type === "select" ? (
                    <select
                      id={`kf-${f.name}`}
                      value={vals[f.name] ?? ""}
                      onChange={(e) => setVals((p) => ({ ...p, [f.name]: e.target.value }))}
                    >
                      {f.options?.map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : f.type === "textarea" ? (
                    <textarea
                      id={`kf-${f.name}`}
                      rows={2}
                      value={vals[f.name] ?? ""}
                      placeholder={f.placeholder}
                      onChange={(e) => setVals((p) => ({ ...p, [f.name]: e.target.value }))}
                    />
                  ) : (
                    <input
                      id={`kf-${f.name}`}
                      type={f.type}
                      required={f.required !== false}
                      step={f.type === "number" ? (f.step ?? "any") : undefined}
                      min={f.type === "number" ? 0 : undefined}
                      value={vals[f.name] ?? ""}
                      placeholder={f.placeholder}
                      autoComplete="off"
                      onChange={(e) => setVals((p) => ({ ...p, [f.name]: e.target.value }))}
                    />
                  )}
                  {f.help && <small className="field-help">{f.help}</small>}
                </label>
              ))}
            </div>
          </section>
          {props.preview && <section className="fsec kf-preview">{props.preview(vals)}</section>}
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost" onClick={props.onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary">
            {props.submitLabel ?? "Guardar"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/* ───────────── Gráficas SVG ───────────── */

/** Globo con el valor del punto que se toca en una gráfica. */
export function ScrubTip(props: {
  fx: number;
  title: string;
  rows: { label: string; value: string; color?: string }[];
}) {
  const text = `${props.title}: ${props.rows.map((r) => (r.label ? `${r.label} ${r.value}` : r.value)).join(", ")}`;
  return (
    <>
      <div
        className={`scrub-tip s-${tipSide(props.fx)}`}
        style={{ left: `${props.fx * 100}%` }}
        aria-hidden="true"
      >
        <small>{props.title}</small>
        {props.rows.map((r) => (
          <span key={r.label || r.value}>
            {r.color && <i style={{ background: r.color }} />}
            {r.label && `${r.label} `}
            <b>{r.value}</b>
          </span>
        ))}
      </div>
      <span className="sr-only" aria-live="polite">
        {text}
      </span>
    </>
  );
}

const withUnit = (v: number, unit?: string) => `${num(v, v < 10 ? 1 : 0)}${unit ? ` ${unit}` : ""}`;

export function LineChart(props: {
  labels: string[];
  series: { name: string; tone: Tone; points: number[]; dashed?: boolean }[];
  unit?: string;
  height?: number;
  goal?: { value: number; label: string };
}) {
  const W = 640;
  const H = props.height ?? 220;
  const pad = { l: 40, r: 14, t: 14, b: 28 };
  const n = props.labels.length;
  const all = props.series.flatMap((s) => s.points).concat(props.goal ? [props.goal.value] : []);
  const max = Math.max(...all, 1) * 1.1;
  const min = Math.min(0, ...all);
  const step = (W - pad.l - pad.r) / Math.max(1, n - 1);
  const x = (i: number) => pad.l + i * step;
  const y = (v: number) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => min + t * (max - min));
  const scrub = useScrub(n, (fx) => (fx * W - pad.l) / step);
  const at = scrub.index;
  // Con muchas fechas se muestran algunas etiquetas, para que no se encimen.
  const every = Math.max(1, Math.ceil(n / 8));
  return (
    <div className="kit-chart scrub" ref={scrub.ref}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${props.series.map((s) => s.name).join(", ")}. Deslice o use las flechas para ver cada valor.`}
        {...scrub.bind}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="ax">
              {num(t, t < 10 ? 1 : 0)}
            </text>
          </g>
        ))}
        {props.goal && (
          <g>
            <line
              x1={pad.l}
              x2={W - pad.r}
              y1={y(props.goal.value)}
              y2={y(props.goal.value)}
              className="goal"
            />
            <text x={W - pad.r} y={y(props.goal.value) - 5} textAnchor="end" className="ax">
              {props.goal.label}
            </text>
          </g>
        )}
        {props.labels.map((l, i) =>
          (i % every === 0 && n - 1 - i >= every / 2) || i === n - 1 ? (
            <text
              key={l + String(i)}
              x={x(i)}
              y={H - 8}
              textAnchor="middle"
              className={at === i ? "ax on" : "ax"}
            >
              {l}
            </text>
          ) : null,
        )}
        {at !== null && (
          <line x1={x(at)} x2={x(at)} y1={pad.t} y2={H - pad.b} className="scrub-guide" />
        )}
        {props.series.map((s) => (
          <g key={s.name}>
            <path
              d={s.points.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(v)}`).join(" ")}
              fill="none"
              stroke={COLOR[s.tone]}
              strokeWidth="2.6"
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={s.dashed ? "6 5" : undefined}
              className="line-draw"
            />
            {s.points.map((v, i) => (
              <circle
                key={`${s.name}${i}`}
                cx={x(i)}
                cy={y(v)}
                r={at === i ? 6 : n > 40 ? 0 : 3.4}
                fill={at === i ? COLOR[s.tone] : "#fff"}
                stroke={at === i ? "#fff" : COLOR[s.tone]}
                strokeWidth={at === i ? 2.5 : 2}
                className="pt"
              />
            ))}
          </g>
        ))}
      </svg>
      {at !== null && (
        <ScrubTip
          fx={x(at) / W}
          title={props.labels[at] ?? ""}
          rows={props.series.map((s) => ({
            label: props.series.length > 1 ? s.name : "",
            value: withUnit(s.points[at] ?? 0, props.unit),
            color: COLOR[s.tone],
          }))}
        />
      )}
      {props.series.length > 1 && (
        <ul className="kit-legend">
          {props.series.map((s) => (
            <li key={s.name}>
              <i style={{ background: COLOR[s.tone] }} /> {s.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BarChart(props: {
  labels: string[];
  series: { name: string; tone: Tone; values: number[] }[];
  unit?: string;
  height?: number;
  stacked?: boolean;
}) {
  const H = props.height ?? 200;
  const n = props.labels.length;
  const totals = props.labels.map((_, i) =>
    props.stacked
      ? props.series.reduce((a, s) => a + (s.values[i] ?? 0), 0)
      : Math.max(...props.series.map((s) => s.values[i] ?? 0)),
  );
  const max = Math.max(...totals, 1);
  const scrub = useScrub(n, (fx) => Math.floor(fx * n));
  const at = scrub.index;
  return (
    <div className="kit-chart scrub" ref={scrub.ref}>
      <div
        className={`kit-bars${at !== null ? " picking" : ""}`}
        style={{ height: H }}
        role="img"
        aria-label={`${props.series.map((s) => s.name).join(", ")}. Deslice o use las flechas para ver cada valor.`}
        {...scrub.bind}
      >
        {props.labels.map((l, i) => (
          <div key={l + String(i)} className={at === i ? "kb-col on" : "kb-col"}>
            <span className="kb-val">{num(totals[i] ?? 0, 1)}</span>
            <div
              className={props.stacked ? "kb-stack" : "kb-group"}
              style={{ height: `${Math.max(4, ((totals[i] ?? 0) / max) * 100)}%` }}
            >
              {props.series.map((s) => (
                <span
                  key={s.name}
                  className="kb-bar"
                  style={{
                    background: COLOR[s.tone],
                    ...(props.stacked
                      ? { flex: `${s.values[i] ?? 0} 0 0` }
                      : { height: `${((s.values[i] ?? 0) / Math.max(totals[i] ?? 1, 1)) * 100}%` }),
                  }}
                />
              ))}
            </div>
            <span className="kb-lab">{l}</span>
          </div>
        ))}
      </div>
      {at !== null && (
        <ScrubTip
          fx={(at + 0.5) / n}
          title={props.labels[at] ?? ""}
          rows={[
            ...props.series.map((s) => ({
              label: props.series.length > 1 ? s.name : "",
              value: withUnit(s.values[at] ?? 0, props.unit),
              color: COLOR[s.tone],
            })),
            ...(props.stacked && props.series.length > 1
              ? [{ label: "Total", value: withUnit(totals[at] ?? 0, props.unit) }]
              : []),
          ]}
        />
      )}
      {props.series.length > 1 && (
        <ul className="kit-legend">
          {props.series.map((s) => (
            <li key={s.name}>
              <i style={{ background: COLOR[s.tone] }} /> {s.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Donut(props: {
  slices: { label: string; value: number; tone: Tone }[];
  center?: ReactNode;
  format?: (n: number) => string;
}) {
  const [on, setOn] = useState<number | null>(null);
  const total = props.slices.reduce((a, s) => a + s.value, 0) || 1;
  const R = 52;
  const C = 2 * Math.PI * R;
  const show = (s: { value: number }) =>
    props.format ? props.format(s.value) : `${Math.round((s.value / total) * 100)} %`;
  const pick = (i: number) => {
    haptic(4);
    setOn((v) => (v === i ? null : i));
  };
  const cur = on !== null ? props.slices[on] : undefined;
  let acc = 0;
  return (
    <div className="kit-donut">
      <div className="kd-ring">
        <svg
          viewBox="0 0 140 140"
          role="img"
          aria-label="Distribución. Toque una parte para ver su valor."
        >
          <circle cx="70" cy="70" r={R} fill="none" stroke="#eef1ed" strokeWidth="18" />
          {props.slices.map((s, i) => {
            const len = (s.value / total) * C;
            const el = (
              <circle
                key={s.label}
                cx="70"
                cy="70"
                r={R}
                fill="none"
                stroke={COLOR[s.tone]}
                strokeWidth={on === i ? 24 : 18}
                strokeDasharray={`${len} ${C - len}`}
                strokeDashoffset={-acc}
                transform="rotate(-90 70 70)"
                className={on !== null && on !== i ? "kd-slice dim" : "kd-slice"}
                onPointerDown={() => pick(i)}
              />
            );
            acc += len;
            return el;
          })}
        </svg>
        <div className="kd-center" aria-live="polite">
          {cur ? (
            <span className="kd-pick">
              <b>{show(cur)}</b>
              <small>{cur.label}</small>
            </span>
          ) : (
            props.center
          )}
        </div>
      </div>
      <ul className="kit-legend col">
        {props.slices.map((s, i) => (
          <li key={s.label} className={on === i ? "on" : ""}>
            <button
              type="button"
              className="kl-btn"
              aria-pressed={on === i}
              onClick={() => pick(i)}
            >
              <i style={{ background: COLOR[s.tone] }} /> {s.label}
              <b>{show(s)}</b>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ───────────── Exportación ───────────── */

/** Descarga un CSV (separado por punto y coma, como lo abre Excel en español). */
export function downloadCsv(name: string, header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v);
    // Evita inyección de fórmulas al abrir en hojas de cálculo.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const csv = `﻿${[header, ...rows].map((r) => r.map(esc).join(";")).join("\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}-${iso(today())}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
