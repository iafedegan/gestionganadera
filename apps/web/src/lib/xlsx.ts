/**
 * Lector mínimo de hojas de cálculo (.xlsx) sin dependencias: abre el ZIP con
 * `DecompressionStream` del navegador y lee la primera hoja. Solo lo necesario para importar
 * un inventario: valores de celda (texto o número), sin estilos ni fórmulas.
 */

export type Cell = string | number | null;

const td = new TextDecoder();

const u16 = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Archivos del ZIP cuyo nombre acepta `want`, ya descomprimidos. */
export async function unzip(
  buf: ArrayBuffer,
  want: (name: string) => boolean,
): Promise<Map<string, Uint8Array>> {
  const b = new Uint8Array(buf);
  // Fin del directorio central: firma 0x06054b50, buscada desde el final (puede haber comentario).
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("El archivo no es un Excel válido (.xlsx).");
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) throw new Error("El archivo de Excel está dañado.");
    const method = u16(b, p + 10);
    const size = u32(b, p + 20);
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const local = u32(b, p + 42);
    const name = td.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!want(name)) continue;
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    const raw = b.subarray(start, start + size);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflateRaw(raw));
    else throw new Error("El archivo de Excel usa una compresión no admitida.");
  }
  return out;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export function xmlText(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#")
      return String.fromCodePoint(
        e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)),
      );
    return ENT[e] ?? m;
  });
}

/** Texto de un nodo con posibles fragmentos con formato (<r><t>…</t></r>). */
const joinT = (xml: string) =>
  [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => xmlText(m[1] ?? "")).join("");

/** «AB12» → 27 (columna base cero). */
export function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Ruta de la primera hoja visible según el libro y sus relaciones. */
function firstSheetPath(files: Map<string, Uint8Array>): string {
  const wb = files.get("xl/workbook.xml");
  const rels = files.get("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const wbx = td.decode(wb);
    const sheet = [...wbx.matchAll(/<sheet\b[^>]*>/g)]
      .map((m) => m[0])
      .find((tag) => !/state="(hidden|veryHidden)"/.test(tag));
    const rid = sheet?.match(/r:id="([^"]+)"/)?.[1];
    if (rid) {
      const rel = [...td.decode(rels).matchAll(/<Relationship\b[^>]*>/g)]
        .map((m) => m[0])
        .find((tag) => tag.includes(`Id="${rid}"`));
      const target = rel?.match(/Target="([^"]+)"/)?.[1];
      if (target) return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    }
  }
  return "xl/worksheets/sheet1.xml";
}

/** Filas de la primera hoja. Las celdas vacías quedan en null; los números siguen siendo números. */
export async function readXlsx(buf: ArrayBuffer): Promise<Cell[][]> {
  const meta = await unzip(buf, (n) =>
    ["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml"].includes(n),
  );
  const path = firstSheetPath(meta);
  const sheetFiles = await unzip(buf, (n) => n === path);
  const sheet = sheetFiles.get(path);
  if (!sheet) throw new Error("El Excel no tiene hojas con datos.");
  const shared = meta.get("xl/sharedStrings.xml");
  const strings = shared
    ? [...td.decode(shared).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => joinT(m[1] ?? ""))
    : [];

  const rows: Cell[][] = [];
  for (const rm of td.decode(sheet).matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowNum = Number(rm[1]?.match(/\br="(\d+)"/)?.[1] ?? rows.length + 1);
    const row: Cell[] = [];
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1] ?? "";
      const body = cm[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const col = ref ? colIndex(ref) : row.length;
      const type = attrs.match(/\bt="([^"]+)"/)?.[1] ?? "n";
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let val: Cell = null;
      if (type === "s") val = strings[Number(v)] ?? null;
      else if (type === "inlineStr") val = joinT(body);
      else if (type === "str" || type === "e") val = v === undefined ? null : xmlText(v);
      else if (type === "b") val = v === "1" ? "VERDADERO" : "FALSO";
      else if (v !== undefined && v !== "") val = Number(v);
      while (row.length < col) row.push(null);
      row[col] = typeof val === "string" && val.trim() === "" ? null : val;
    }
    while (rows.length < rowNum - 1) rows.push([]);
    rows.push(row);
  }
  return rows;
}

/** CSV de Excel en español (punto y coma) o internacional (coma o tabulador), con comillas. */
export function parseCsv(text: string): Cell[][] {
  const clean = text.replace(/^﻿/, "");
  const first = clean.split(/\r?\n/, 1)[0] ?? "";
  const count = (ch: string) => first.split(ch).length - 1;
  const sep = [";", ",", "\t"].sort((a, b) => count(b) - count(a))[0] ?? ",";
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = "";
  let quoted = false;
  const push = () => {
    row.push(field.trim() === "" ? null : field.trim());
    field = "";
  };
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i] as string;
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) push();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      push();
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    push();
    rows.push(row);
  }
  return rows;
}
