import type { ModuleKey } from "../modules";

/**
 * Widgets del Inicio, como en el iPhone: cada usuario escoge cuáles ve, en qué orden y de qué
 * tamaño. Aquí está el catálogo y las reglas (qué se puede agregar según el rol, tamaños
 * permitidos, orden) sin nada de pantalla, para poder probarlo.
 */

/** s: un cuadro; m: dos cuadros a lo ancho; l: dos por dos. */
export type WidgetSize = "s" | "m" | "l";

export type WidgetKind =
  | "animales"
  | "leche"
  | "leche-hoy"
  | "prenadas"
  | "palpar"
  | "plata"
  | "clima"
  | "avisos"
  | "proyeccion"
  | "pronostico"
  | "asistente"
  | "atajo";

export interface WidgetDef {
  kind: WidgetKind;
  title: string;
  description: string;
  sizes: readonly WidgetSize[];
  /** Módulo que el rol debe poder ver para agregarlo. */
  module?: ModuleKey;
}

export interface PlacedWidget {
  id: string;
  kind: WidgetKind;
  size: WidgetSize;
  /** Solo para los atajos: el módulo que abre. */
  module?: ModuleKey;
}

export interface HomeLayout {
  v: 1;
  /** La barra «van bien · por revisar» arriba de los widgets. */
  health: boolean;
  widgets: PlacedWidget[];
}

export const WIDGETS: readonly WidgetDef[] = [
  {
    kind: "animales",
    title: "Animales",
    description: "Cuántos tiene y de qué especie",
    sizes: ["s", "m"],
    module: "animales",
  },
  {
    kind: "leche",
    title: "Leche, 7 días",
    description: "Litros de la semana y si subió o bajó",
    sizes: ["s", "m", "l"],
    module: "produccion",
  },
  {
    kind: "leche-hoy",
    title: "Leche de hoy",
    description: "Lo ordeñado hoy frente a ayer",
    sizes: ["s", "m"],
    module: "produccion",
  },
  {
    kind: "prenadas",
    title: "Preñadas",
    description: "Hembras preñadas y su porcentaje",
    sizes: ["s", "m"],
    module: "reproduccion",
  },
  {
    kind: "palpar",
    title: "Por palpar",
    description: "Servidas hace más de 35 días sin diagnóstico",
    sizes: ["s", "m"],
    module: "reproduccion",
  },
  {
    kind: "plata",
    title: "Plata del mes",
    description: "Si la finca va ganando o perdiendo",
    sizes: ["s", "m"],
    module: "economia",
  },
  {
    kind: "clima",
    title: "Clima hoy",
    description: "Temperatura y estrés por calor",
    sizes: ["s", "m"],
  },
  {
    kind: "avisos",
    title: "Avisos",
    description: "Lo pendiente o urgente",
    sizes: ["s", "m", "l"],
  },
  {
    kind: "proyeccion",
    title: "Lo que viene",
    description: "Partos de 90 días y la agenda próxima",
    sizes: ["s", "m", "l"],
    module: "proyeccion",
  },
  {
    kind: "pronostico",
    title: "Leche, próximos 30 días",
    description: "Pronóstico del modelo y vacas que bajaron",
    sizes: ["s", "m"],
    module: "proyeccion",
  },
  {
    kind: "asistente",
    title: "Pregúntele a su finca",
    description: "El asistente con IA, a un toque",
    sizes: ["s", "m"],
  },
  {
    kind: "atajo",
    title: "Atajo",
    description: "Abre un módulo directamente",
    sizes: ["s"],
  },
];

export const WIDGET: Record<WidgetKind, WidgetDef> = Object.fromEntries(
  WIDGETS.map((w) => [w.kind, w]),
) as Record<WidgetKind, WidgetDef>;

/** Lo de siempre: el Inicio tal como venía, para quien no lo ha cambiado. */
const DEFAULT: readonly WidgetKind[] = [
  "animales",
  "leche",
  "prenadas",
  "plata",
  "clima",
  "avisos",
];

let seq = 0;
export const newId = (kind: string) => `${kind}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** Si el rol puede tener este widget (y, en los atajos, abrir su módulo). */
export function allowed(
  w: { kind: WidgetKind; module?: ModuleKey },
  canSee: (m: ModuleKey) => boolean,
) {
  const def = WIDGET[w.kind];
  if (!def) return false;
  if (def.module && !canSee(def.module)) return false;
  if (w.kind === "atajo") return Boolean(w.module && w.module !== "inicio" && canSee(w.module));
  return true;
}

export function defaultLayout(canSee: (m: ModuleKey) => boolean): HomeLayout {
  return {
    v: 1,
    health: true,
    widgets: DEFAULT.filter((k) => allowed({ kind: k }, canSee)).map((k) => ({
      id: k,
      kind: k,
      size: "s",
    })),
  };
}

const SIZES: readonly WidgetSize[] = ["s", "m", "l"];

/**
 * Revisa lo guardado: quita lo que ya no existe o el rol no puede ver, repetidos y tamaños que
 * el widget no admite. Cualquier cosa rara vuelve al Inicio de siempre.
 */
export function sanitize(raw: unknown, canSee: (m: ModuleKey) => boolean): HomeLayout {
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1) {
    return defaultLayout(canSee);
  }
  const r = raw as { health?: unknown; widgets?: unknown };
  if (!Array.isArray(r.widgets)) return defaultLayout(canSee);
  const seenKind = new Set<string>();
  const seenId = new Set<string>();
  const widgets: PlacedWidget[] = [];
  for (const x of r.widgets as unknown[]) {
    if (!x || typeof x !== "object") continue;
    const w = x as Partial<PlacedWidget>;
    if (typeof w.kind !== "string" || !(w.kind in WIDGET)) continue;
    const kind = w.kind as WidgetKind;
    const module = typeof w.module === "string" ? (w.module as ModuleKey) : undefined;
    if (!allowed({ kind, ...(module ? { module } : {}) }, canSee)) continue;
    const key = kind === "atajo" ? `atajo:${module}` : kind;
    if (seenKind.has(key)) continue;
    const id = typeof w.id === "string" && w.id && !seenId.has(w.id) ? w.id : newId(kind);
    const def = WIDGET[kind];
    const size =
      typeof w.size === "string" &&
      SIZES.includes(w.size as WidgetSize) &&
      def.sizes.includes(w.size as WidgetSize)
        ? (w.size as WidgetSize)
        : (def.sizes[0] as WidgetSize);
    seenKind.add(key);
    seenId.add(id);
    widgets.push({ id, kind, size, ...(kind === "atajo" && module ? { module } : {}) });
  }
  return { v: 1, health: r.health !== false, widgets };
}

/** Widgets que todavía se pueden agregar (los que no están puestos y el rol puede ver). */
export function available(layout: HomeLayout, canSee: (m: ModuleKey) => boolean): WidgetDef[] {
  const placed = new Set(layout.widgets.map((w) => w.kind));
  return WIDGETS.filter((d) => d.kind !== "atajo" && !placed.has(d.kind) && allowed(d, canSee));
}

/** Módulos que se pueden agregar como atajo (los que el rol ve y aún no tienen uno). */
export function shortcutModules(
  layout: HomeLayout,
  modules: readonly ModuleKey[],
  canSee: (m: ModuleKey) => boolean,
): ModuleKey[] {
  const placed = new Set(layout.widgets.filter((w) => w.kind === "atajo").map((w) => w.module));
  return modules.filter((m) => m !== "inicio" && canSee(m) && !placed.has(m));
}

export function addWidget(
  layout: HomeLayout,
  kind: WidgetKind,
  size?: WidgetSize,
  module?: ModuleKey,
): HomeLayout {
  const def = WIDGET[kind];
  const s = size && def.sizes.includes(size) ? size : (def.sizes[0] as WidgetSize);
  const exists = layout.widgets.some((w) =>
    kind === "atajo" ? w.kind === "atajo" && w.module === module : w.kind === kind,
  );
  if (exists || (kind === "atajo" && !module)) return layout;
  const w: PlacedWidget = { id: newId(kind), kind, size: s, ...(module ? { module } : {}) };
  return { ...layout, widgets: [...layout.widgets, w] };
}

export function removeWidget(layout: HomeLayout, id: string): HomeLayout {
  return { ...layout, widgets: layout.widgets.filter((w) => w.id !== id) };
}

/** Pone el widget en la posición `to` (se acota a la lista). */
export function moveWidget(layout: HomeLayout, id: string, to: number): HomeLayout {
  const from = layout.widgets.findIndex((w) => w.id === id);
  if (from < 0) return layout;
  const list = [...layout.widgets];
  const [w] = list.splice(from, 1);
  const at = Math.max(0, Math.min(list.length, to));
  if (at === from || !w) return layout;
  list.splice(at, 0, w);
  return { ...layout, widgets: list };
}

/** Siguiente tamaño permitido del widget (vuelve al primero después del último). */
export function nextSize(w: PlacedWidget): WidgetSize {
  const sizes = WIDGET[w.kind].sizes;
  const i = sizes.indexOf(w.size);
  return sizes[(i + 1) % sizes.length] as WidgetSize;
}

export function resizeWidget(layout: HomeLayout, id: string, size: WidgetSize): HomeLayout {
  return {
    ...layout,
    widgets: layout.widgets.map((w) =>
      w.id === id && WIDGET[w.kind].sizes.includes(size) ? { ...w, size } : w,
    ),
  };
}

/** Cuadros que ocupan (para saber si caben en una pantalla o toca desplazar). */
export const cells = (layout: HomeLayout) =>
  layout.widgets.reduce((n, w) => n + (w.size === "s" ? 1 : w.size === "m" ? 2 : 4), 0);

export const SIZE_LABEL: Record<WidgetSize, string> = {
  s: "Pequeño",
  m: "Mediano",
  l: "Grande",
};
