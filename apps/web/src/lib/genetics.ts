/**
 * Banco genético de la finca: termos de nitrógeno, pajillas de semen y embriones.
 * Las existencias no se editan: salen de sumar entradas y restar usos y descartes,
 * igual que la bodega de insumos.
 */

export type GenKind = "Pajilla" | "Embrión";
export type GenMovKind = "Entrada" | "Uso" | "Descarte";

export interface Termo {
  id: string;
  nombre: string;
  ubicacion: string;
  /** Días entre recargas de nitrógeno, según el fabricante. */
  cadaDias: number;
  /** Fecha de la última recarga conocida al crearlo (AAAA-MM-DD). */
  recarga: string;
}

export interface Recarga {
  termoId: string;
  fecha: string;
  litros?: number;
}

export interface GenItem {
  id: string;
  tipo: GenKind;
  /** Código impreso en la pajilla o en la pajuela del embrión. */
  codigo: string;
  /** Toro (pajilla) o cruce donante × toro (embrión). */
  origen: string;
  raza: string;
  especie: "bovino" | "bufalino";
  /** Semen convencional o sexado; en embriones, fresco o congelado. */
  presentacion: string;
  termoId: string;
  canastilla: string;
  proveedor: string;
}

export interface GenMov {
  id: string;
  itemId: string;
  fecha: string;
  tipo: GenMovKind;
  cantidad: number;
  /** Hembra servida o transferida, cuando es un uso. */
  animal?: string;
  nota?: string;
}

/** Unidades disponibles por ítem. Nunca negativas en pantalla, aunque los registros no cuadren. */
export function stockOf(movs: GenMov[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of movs) {
    const sign = m.tipo === "Entrada" ? 1 : -1;
    out.set(m.itemId, (out.get(m.itemId) ?? 0) + sign * m.cantidad);
  }
  for (const [k, v] of out) out.set(k, Math.max(0, v));
  return out;
}

/** Cómo se nombra el material en el registro del servicio: toro y código. */
export const sireLabel = (i: GenItem) => `${i.origen} (${i.codigo})`.slice(0, 60);

/** Material con existencias, para elegirlo al registrar un servicio de IA o una transferencia. */
export function availableFor(
  via: "IA" | "Transferencia de embrión",
  items: GenItem[],
  stock: Map<string, number>,
): GenItem[] {
  const tipo: GenKind = via === "IA" ? "Pajilla" : "Embrión";
  return items
    .filter((i) => i.tipo === tipo && (stock.get(i.id) ?? 0) > 0)
    .sort((a, b) => a.origen.localeCompare(b.origen, "es"));
}

const DAY = 864e5;
const between = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
const plus = (s: string, n: number) =>
  new Date(Date.parse(`${s}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export interface TermoStatus {
  termo: Termo;
  ultima: string;
  proxima: string;
  /** Días que faltan (negativo: vencida). */
  faltan: number;
  tone: "verde" | "ambar" | "rojo";
}

/** Próxima recarga de cada termo: la última registrada más su intervalo. */
export function termoStatus(t: Termo, recargas: Recarga[], today: string): TermoStatus {
  const ultima = recargas
    .filter((r) => r.termoId === t.id)
    .reduce((acc, r) => (r.fecha > acc ? r.fecha : acc), t.recarga);
  const proxima = plus(ultima, t.cadaDias);
  const faltan = between(today, proxima);
  const aviso = Math.max(3, Math.round(t.cadaDias * 0.2));
  return {
    termo: t,
    ultima,
    proxima,
    faltan,
    tone: faltan < 0 ? "rojo" : faltan <= aviso ? "ambar" : "verde",
  };
}

export interface RepLike {
  tag: string;
  fecha: string;
  tipo: string;
  macho?: string | undefined;
  via?: string | undefined;
  resultado?: string | undefined;
}

export interface SireFertility {
  toro: string;
  servicios: number;
  /** Servicios con diagnóstico posterior (preñada o vacía). */
  diagnosticados: number;
  prenadas: number;
  /** Preñadas / diagnosticados, en porcentaje; null sin diagnósticos. */
  concepcion: number | null;
}

/**
 * Concepción por toro o pajilla: cada servicio se atribuye al primer diagnóstico de esa hembra
 * que llegue después y antes de su siguiente servicio. Los servicios sin diagnóstico no cuentan
 * como vacíos: se muestran aparte.
 */
export function fertilityBySire(events: RepLike[]): SireFertility[] {
  const byTag = new Map<string, RepLike[]>();
  for (const e of events) {
    if (e.tipo !== "servicio" && e.tipo !== "dx") continue;
    const list = byTag.get(e.tag) ?? [];
    list.push(e);
    byTag.set(e.tag, list);
  }
  const acc = new Map<string, SireFertility>();
  for (const list of byTag.values()) {
    list.sort((a, b) =>
      a.fecha === b.fecha ? (a.tipo === "servicio" ? -1 : 1) : a.fecha < b.fecha ? -1 : 1,
    );
    list.forEach((e, i) => {
      if (e.tipo !== "servicio") return;
      const toro = (e.macho ?? "").trim() || "Sin dato";
      const s = acc.get(toro) ?? {
        toro,
        servicios: 0,
        diagnosticados: 0,
        prenadas: 0,
        concepcion: null,
      };
      s.servicios++;
      for (const next of list.slice(i + 1)) {
        if (next.tipo === "servicio") break;
        if (next.resultado === "Preñada" || next.resultado === "Vacía") {
          s.diagnosticados++;
          if (next.resultado === "Preñada") s.prenadas++;
          break;
        }
      }
      acc.set(toro, s);
    });
  }
  return [...acc.values()]
    .map((s) => ({
      ...s,
      concepcion: s.diagnosticados ? Math.round((s.prenadas / s.diagnosticados) * 1000) / 10 : null,
    }))
    .sort((a, b) => b.servicios - a.servicios);
}
