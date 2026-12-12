import type { AnimalRegisterPayload, Category, EntryReason, Species } from "@ganaderia/contracts";
import { type ParentRef, normalizeTag, validateRegistration } from "@ganaderia/domain";
import type { Cell } from "./xlsx";

/**
 * Importación del inventario desde Excel o CSV. Reconoce los encabezados más comunes, valida
 * cada fila con las mismas reglas del registro manual y nunca inventa datos: lo que falta o no
 * se entiende queda como error de esa fila, para que la persona lo corrija.
 */

export type ImportField =
  | "tag"
  | "species"
  | "sex"
  | "category"
  | "birth"
  | "entryDate"
  | "reason"
  | "origin"
  | "mother"
  | "father"
  | "farm"
  | "breed"
  | "notes";

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Encabezados aceptados para cada dato (ya normalizados: sin tildes ni signos). */
const HEADERS: Record<ImportField, string[]> = {
  tag: ["arete", "identificacion", "id", "numero", "chapeta", "codigo", "animal", "nombre"],
  species: ["especie"],
  sex: ["sexo"],
  category: ["categoria", "tipo", "clase"],
  birth: ["fecha de nacimiento", "nacimiento", "f nacimiento", "fecha nacimiento", "fnac"],
  entryDate: ["fecha de entrada", "entrada", "fecha de ingreso", "ingreso", "fecha entrada"],
  reason: ["motivo de entrada", "motivo", "motivo entrada", "origen del animal"],
  origin: ["procedencia", "vendedor", "origen"],
  mother: ["madre", "arete madre", "madre arete", "mama"],
  father: ["padre", "arete padre", "padre arete", "toro padre", "reproductor"],
  farm: ["finca", "predio", "hacienda"],
  breed: ["raza"],
  notes: ["notas", "observaciones", "observacion", "comentarios"],
};

export const TEMPLATE_HEADERS = [
  "Arete",
  "Especie",
  "Sexo",
  "Categoría",
  "Fecha de nacimiento",
  "Fecha de entrada",
  "Motivo de entrada",
  "Madre",
  "Padre",
  "Raza",
  "Notas",
];

export const TEMPLATE_EXAMPLE = [
  "BOV-001",
  "Bovino",
  "Hembra",
  "Vaca",
  "15/03/2021",
  "01/01/2026",
  "Inventario inicial",
  "",
  "",
  "Gyr x Holstein",
  "",
];

/** Encuentra la fila de encabezados (entre las primeras 10) y a qué dato corresponde cada columna. */
export function detectColumns(table: Cell[][]): {
  headerRow: number;
  columns: Partial<Record<ImportField, number>>;
} {
  let best = { headerRow: -1, columns: {} as Partial<Record<ImportField, number>>, hits: 0 };
  for (let r = 0; r < Math.min(10, table.length); r++) {
    const columns: Partial<Record<ImportField, number>> = {};
    let hits = 0;
    (table[r] ?? []).forEach((cell, c) => {
      if (typeof cell !== "string") return;
      const h = norm(cell);
      for (const [field, names] of Object.entries(HEADERS) as [ImportField, string[]][]) {
        if (columns[field] !== undefined) continue;
        if (names.includes(h)) {
          columns[field] = c;
          hits++;
          return;
        }
      }
    });
    if (hits > best.hits) best = { headerRow: r, columns, hits };
  }
  return { headerRow: best.headerRow, columns: best.columns };
}

const text = (c: Cell | undefined): string =>
  c === null || c === undefined ? "" : String(c).trim();

/** Fecha de Excel (número de serie), DD/MM/AAAA, D-M-AA o AAAA-MM-DD → AAAA-MM-DD. */
export function parseDate(c: Cell | undefined): string | null | "invalida" {
  if (c === null || c === undefined || text(c) === "") return null;
  if (typeof c === "number") {
    if (c < 1 || c > 2_958_465) return "invalida";
    // Serie de Excel: días desde 1899-12-30 (incluye el 29/02/1900 que no existió).
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(c) * 86_400_000);
    return d.toISOString().slice(0, 10);
  }
  const s = text(c);
  let y: number;
  let m: number;
  let d: number;
  let iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) {
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
  } else {
    iso = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (!iso) return "invalida";
    d = Number(iso[1]);
    m = Number(iso[2]);
    y = Number(iso[3]);
    if (y < 100) y += y > 50 ? 1900 : 2000;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return "invalida";
  return date.toISOString().slice(0, 10);
}

function parseSpecies(s: string): Species | null {
  const v = norm(s);
  if (!v) return null;
  if (/^(bovin|bov$|bo$|vacun|res)/.test(v)) return "bovino";
  if (/^(bufal|bufa|bu$|bufalo|bufala)/.test(v)) return "bufalino";
  return null;
}

function parseSex(s: string): "hembra" | "macho" | null {
  const v = norm(s);
  if (["hembra", "h", "f", "femenino", "fem"].includes(v)) return "hembra";
  if (["macho", "m", "masculino", "masc"].includes(v)) return "macho";
  return null;
}

function parseCategory(s: string): Category | null {
  const v = norm(s);
  if (!v) return null;
  if (/^(ternero|ternera|cria|becerr|bucer)/.test(v)) return "ternero";
  if (/^novilla/.test(v)) return "novilla";
  if (/^(novillo|torete|levante macho|ceba)/.test(v)) return "novillo";
  if (/^(vaca|bufala)/.test(v)) return "vaca";
  if (/^(toro|reproductor|bufalo)/.test(v)) return "toro";
  if (v === "otro" || v === "otra") return "otro";
  return null;
}

function parseReason(s: string): EntryReason | null {
  const v = norm(s);
  if (!v || v.startsWith("inventario") || v === "inicial") return "inventario_inicial";
  if (v.startsWith("compra") || v.startsWith("comprad")) return "compra";
  if (v.startsWith("nacimiento") || v.startsWith("nacio") || v.startsWith("nacid"))
    return "nacimiento";
  if (v.startsWith("reingreso")) return "reingreso";
  return null;
}

export interface ExistingAnimal extends ParentRef {
  tag: string;
}

export interface ImportContext {
  today: string;
  farms: { id: string; name: string }[];
  /** Finca elegida en el diálogo, para filas sin columna «Finca». */
  defaultFarmId: string;
  /** Especie para filas sin columna «Especie» (la persona la elige en el diálogo). */
  defaultSpecies: Species;
  existing: ExistingAnimal[];
  newId(): string;
}

export interface ImportRow {
  /** Número de fila tal como se ve en Excel. */
  line: number;
  tag: string;
  payload: AnimalRegisterPayload | null;
  errors: string[];
}

export interface ImportResult {
  rows: ImportRow[];
  missing: ImportField[];
  headerRow: number;
}

export const MAX_ROWS = 3000;

/** Convierte la tabla leída en registros listos para encolar, en un orden que respeta la genealogía. */
export function buildImport(table: Cell[][], ctx: ImportContext): ImportResult {
  const { headerRow, columns } = detectColumns(table);
  const required: ImportField[] = ["tag", "sex", "category"];
  const missing = required.filter((f) => columns[f] === undefined);
  if (headerRow < 0 || missing.length > 0) return { rows: [], missing, headerRow };

  const get = (row: Cell[], f: ImportField) => {
    const i = columns[f];
    return i === undefined ? undefined : row[i];
  };
  const farmByName = new Map(ctx.farms.map((f) => [norm(f.name), f.id]));
  const existingByTag = new Map(ctx.existing.map((a) => [a.tag, a]));

  // Primera pasada: identidad de cada fila, para resolver madres y padres dentro del mismo archivo.
  const body = table
    .slice(headerRow + 1)
    .map((row, i) => ({ row, line: headerRow + i + 2 }))
    .filter(({ row }) => row.some((c) => text(c) !== ""));
  const seen = new Map<string, number>();
  const inFile = new Map<string, ExistingAnimal>();
  const pre = body.map(({ row, line }) => {
    const tag = normalizeTag(text(get(row, "tag")));
    const species = parseSpecies(text(get(row, "species"))) ?? ctx.defaultSpecies;
    const sex = parseSex(text(get(row, "sex")));
    const id = ctx.newId();
    if (tag && sex && !inFile.has(tag)) inFile.set(tag, { id, tag, species, sex });
    seen.set(tag, (seen.get(tag) ?? 0) + 1);
    return { row, line, tag, species, sex, id };
  });

  const rows: ImportRow[] = pre.map(({ row, line, tag, species, sex, id }) => {
    const errors: string[] = [];
    if (!tag) errors.push("Falta el arete.");
    else if (tag.length > 40) errors.push("El arete tiene más de 40 caracteres.");
    else if ((seen.get(tag) ?? 0) > 1) errors.push(`El arete ${tag} está repetido en el archivo.`);
    else if (existingByTag.has(tag)) errors.push(`Ya existe un animal activo con el arete ${tag}.`);

    const spText = text(get(row, "species"));
    if (spText && !parseSpecies(spText)) errors.push(`Especie «${spText}» no reconocida.`);
    if (!sex) errors.push(`Sexo «${text(get(row, "sex"))}» no reconocido (Hembra o Macho).`);
    const catText = text(get(row, "category"));
    const category = parseCategory(catText);
    if (!category)
      errors.push(
        catText
          ? `Categoría «${catText}» no reconocida (Ternero, Novilla, Novillo, Vaca, Toro u Otro).`
          : "Falta la categoría.",
      );

    const birth = parseDate(get(row, "birth"));
    if (birth === "invalida") errors.push("La fecha de nacimiento no es válida.");
    const entryRaw = parseDate(get(row, "entryDate"));
    if (entryRaw === "invalida") errors.push("La fecha de entrada no es válida.");
    const reasonText = text(get(row, "reason"));
    const reason = parseReason(reasonText);
    if (!reason) errors.push(`Motivo de entrada «${reasonText}» no reconocido.`);
    // Sin fecha de entrada: la del nacimiento si nació en la finca; si no, hoy.
    const entryDate =
      entryRaw && entryRaw !== "invalida"
        ? entryRaw
        : reason === "nacimiento" && birth && birth !== "invalida"
          ? birth
          : ctx.today;

    let farmId = ctx.defaultFarmId;
    const farmText = text(get(row, "farm"));
    if (farmText) {
      const f = farmByName.get(norm(farmText));
      if (f) farmId = f;
      else errors.push(`La finca «${farmText}» no existe.`);
    }
    if (!farmId) errors.push("Elija la finca de destino.");

    const parent = (f: "mother" | "father") => {
      const t = normalizeTag(text(get(row, f)));
      if (!t) return { ref: undefined };
      const ref = existingByTag.get(t) ?? inFile.get(t);
      if (!ref) errors.push(`${f === "mother" ? "La madre" : "El padre"} ${t} no está en el hato.`);
      return { ref };
    };
    const mother = parent("mother").ref;
    const father = parent("father").ref;

    const breed = text(get(row, "breed"));
    const notesText = [breed ? `Raza: ${breed}` : "", text(get(row, "notes"))]
      .filter(Boolean)
      .join(" · ");
    const origin = text(get(row, "origin"));

    if (errors.length > 0 || !sex || !category || !reason)
      return { line, tag, payload: null, errors };

    const payload: AnimalRegisterPayload = {
      id,
      farmId,
      tag,
      species,
      sex,
      category,
      entry: {
        reason,
        occurredAt: entryDate,
        ...(origin ? { origin: origin.slice(0, 120) } : {}),
      },
      ...(birth && birth !== "invalida" ? { birthDate: { date: birth, precision: "exacta" } } : {}),
      ...(mother ? { motherId: mother.id } : {}),
      ...(father ? { fatherId: father.id } : {}),
      ...(notesText ? { notes: notesText.slice(0, 500) } : {}),
    };
    for (const issue of validateRegistration(payload, {
      today: ctx.today,
      mother,
      father,
    }))
      errors.push(issue.message);
    return { line, tag, payload: errors.length ? null : payload, errors };
  });

  // Un hijo cuyo padre o madre está en el archivo con errores tampoco se puede registrar.
  const failed = new Set(rows.filter((r) => !r.payload).map((r) => r.tag));
  for (const r of rows) {
    if (!r.payload) continue;
    const bad = [r.payload.motherId, r.payload.fatherId]
      .map((pid) => [...inFile.values()].find((a) => a.id === pid)?.tag)
      .filter((t): t is string => Boolean(t) && failed.has(t as string));
    if (bad.length > 0) {
      r.errors.push(`Corrija primero la fila de ${bad.join(" y ")}.`);
      r.payload = null;
    }
  }

  return { rows: orderByGenealogy(rows), missing: [], headerRow };
}

/** Madres y padres antes que sus crías: el servidor exige que el progenitor ya exista. */
function orderByGenealogy(rows: ImportRow[]): ImportRow[] {
  const byId = new Map(rows.flatMap((r) => (r.payload ? [[r.payload.id, r] as const] : [])));
  const out: ImportRow[] = [];
  const done = new Set<ImportRow>();
  const visit = (r: ImportRow, depth: number) => {
    if (done.has(r) || depth > 50) return;
    for (const pid of [r.payload?.motherId, r.payload?.fatherId]) {
      const p = pid ? byId.get(pid) : undefined;
      if (p && p !== r) visit(p, depth + 1);
    }
    done.add(r);
    out.push(r);
  };
  for (const r of rows) visit(r, 0);
  return out;
}
