import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type ImportContext,
  TEMPLATE_EXAMPLE,
  TEMPLATE_HEADERS,
  buildImport,
  detectColumns,
  parseDate,
} from "./importAnimals";
import { parseCsv, readXlsx } from "./xlsx";

let n = 0;
const ctx = (over: Partial<ImportContext> = {}): ImportContext => ({
  today: "2026-12-10",
  farms: [
    { id: "f1", name: "La Esperanza" },
    { id: "f2", name: "El Recreo" },
  ],
  defaultFarmId: "f1",
  defaultSpecies: "bovino",
  existing: [],
  newId: () => `00000000-0000-7000-8000-${String(++n).padStart(12, "0")}`,
  ...over,
});

describe("lectura de archivos", () => {
  it("lee la primera hoja de un .xlsx con textos compartidos, números y fechas", async () => {
    const buf = readFileSync(new URL("./__fixtures__/inventario.xlsx", import.meta.url));
    const rows = await readXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    expect(rows[0]?.[0]).toBe("Inventario Hacienda La Esperanza");
    expect(rows[2]).toEqual([
      "Arete",
      "Especie",
      "Sexo",
      "Categoría",
      "Fecha de nacimiento",
      "Madre",
      "Raza",
      "Notas",
    ]);
    expect(rows[3]?.[0]).toBe("bov 010");
    expect(rows[3]?.[7]).toBe("Mansa & buena");
    expect(rows[4]?.[0]).toBe(12);
    // La fecha llega como número de serie de Excel.
    expect(parseDate(rows[3]?.[4] ?? null)).toBe("2020-05-04");
  });

  it("CSV de Excel en español: punto y coma, comillas y BOM", () => {
    const rows = parseCsv('﻿Arete;Notas\r\nB-1;"Dijo ""mansa""; buena"\r\nB-2;\r\n');
    expect(rows).toEqual([
      ["Arete", "Notas"],
      ["B-1", 'Dijo "mansa"; buena'],
      ["B-2", null],
    ]);
  });

  it("la plantilla se vuelve a leer con sus propios encabezados", () => {
    const csv = [TEMPLATE_HEADERS, TEMPLATE_EXAMPLE].map((r) => r.join(";")).join("\n");
    const { columns } = detectColumns(parseCsv(csv));
    expect(Object.keys(columns).sort()).toEqual(
      [
        "birth",
        "breed",
        "category",
        "entryDate",
        "father",
        "mother",
        "notes",
        "reason",
        "sex",
        "species",
        "tag",
      ].sort(),
    );
  });
});

describe("fechas", () => {
  it("acepta formatos colombianos y rechaza fechas imposibles", () => {
    expect(parseDate("04/05/2020")).toBe("2020-05-04");
    expect(parseDate("4-5-20")).toBe("2020-05-04");
    expect(parseDate("2020-05-04")).toBe("2020-05-04");
    expect(parseDate("31/02/2020")).toBe("invalida");
    expect(parseDate("mañana")).toBe("invalida");
    expect(parseDate(null)).toBeNull();
  });
});

describe("buildImport", () => {
  it("convierte el Excel de prueba y pone a la madre antes que su cría", async () => {
    const buf = readFileSync(new URL("./__fixtures__/inventario.xlsx", import.meta.url));
    const table = await readXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const r = buildImport(table, ctx());
    expect(r.missing).toEqual([]);
    expect(r.rows.map((x) => [x.line, x.tag, x.errors])).toEqual([
      [4, "BOV 010", []],
      [5, "12", []],
      [6, "BU-7", []],
    ]);
    const [vaca, cria, bufalo] = r.rows.map((x) => x.payload);
    expect(vaca?.notes).toBe("Raza: Gyr · Mansa & buena");
    expect(cria?.category).toBe("ternero");
    expect(cria?.motherId).toBe(vaca?.id);
    expect(bufalo).toMatchObject({ species: "bufalino", sex: "macho", category: "toro" });
    expect(bufalo?.birthDate).toEqual({ date: "2019-07-03", precision: "exacta" });
    expect(vaca?.entry).toEqual({ reason: "inventario_inicial", occurredAt: "2026-12-10" });
  });

  it("reporta lo que falta o no cuadra sin inventar datos", () => {
    const table = parseCsv(
      [
        "Arete;Sexo;Categoría;Finca;Fecha de entrada",
        "A-1;Hembra;Toro;La Esperanza;",
        "A-2;X;Vaca;;",
        "A-3;Macho;Toro;Otra finca;",
        "A-4;Hembra;Vaca;;01/01/2030",
        "A-4;Hembra;Vaca;;",
        "EXISTE;Hembra;Vaca;El Recreo;",
      ].join("\n"),
    );
    const r = buildImport(
      table,
      ctx({ existing: [{ id: "x", tag: "EXISTE", species: "bovino", sex: "hembra" }] }),
    );
    const errs = Object.fromEntries(r.rows.map((x) => [x.line, x.errors.join(" | ")]));
    expect(errs[2]).toContain("La categoría no corresponde al sexo.");
    expect(errs[3]).toContain("Sexo «X» no reconocido");
    expect(errs[4]).toContain("La finca «Otra finca» no existe.");
    expect(errs[5]).toContain("repetido en el archivo");
    expect(errs[7]).toContain("Ya existe un animal activo con el arete EXISTE.");
    expect(r.rows.every((x) => x.payload === null)).toBe(true);
  });

  it("sin columnas obligatorias no importa nada y dice cuáles faltan", () => {
    const r = buildImport(parseCsv("Arete;Raza\nA-1;Gyr"), ctx());
    expect(r.missing).toEqual(["sex", "category"]);
    expect(r.rows).toEqual([]);
  });

  it("la cría de una madre con error tampoco se registra", () => {
    const table = parseCsv("Arete;Sexo;Categoría;Madre\nM-1;Hembra;Toro;\nC-1;Hembra;Ternera;M-1");
    const r = buildImport(table, ctx());
    expect(r.rows.find((x) => x.tag === "C-1")?.errors).toContain(
      "Corrija primero la fila de M-1.",
    );
  });

  it("usa la especie elegida cuando el archivo no la trae", () => {
    const r = buildImport(
      parseCsv("Arete;Sexo;Categoría\nB-1;Hembra;Bufala"),
      ctx({ defaultSpecies: "bufalino" }),
    );
    expect(r.rows[0]?.payload).toMatchObject({ species: "bufalino", category: "vaca" });
  });
});
