import { describe, expect, it } from "vitest";
import {
  type GenItem,
  type GenMov,
  availableFor,
  fertilityBySire,
  stockOf,
  termoStatus,
} from "./genetics";

const item = (id: string, tipo: GenItem["tipo"], origen: string): GenItem => ({
  id,
  tipo,
  codigo: `C-${id}`,
  origen,
  raza: "Gyr",
  especie: "bovino",
  presentacion: "Convencional",
  termoId: "t1",
  canastilla: "1",
  proveedor: "",
});
const mov = (itemId: string, tipo: GenMov["tipo"], cantidad: number): GenMov => ({
  id: `${itemId}-${tipo}-${cantidad}`,
  itemId,
  fecha: "2026-11-01",
  tipo,
  cantidad,
});

describe("banco genético", () => {
  it("las existencias salen de entradas menos usos y descartes", () => {
    const s = stockOf([
      mov("a", "Entrada", 10),
      mov("a", "Uso", 3),
      mov("a", "Descarte", 1),
      mov("b", "Entrada", 1),
      mov("b", "Uso", 2),
    ]);
    expect(s.get("a")).toBe(6);
    // Registros que no cuadran nunca muestran existencias negativas.
    expect(s.get("b")).toBe(0);
  });

  it("al servir por IA ofrece solo pajillas con existencias; en TE, solo embriones", () => {
    const items = [
      item("a", "Pajilla", "Zeus"),
      item("b", "Pajilla", "Atlas"),
      item("e", "Embrión", "Luna x Zeus"),
    ];
    const stock = new Map([
      ["a", 2],
      ["b", 0],
      ["e", 1],
    ]);
    expect(availableFor("IA", items, stock).map((i) => i.id)).toEqual(["a"]);
    expect(availableFor("Transferencia de embrión", items, stock).map((i) => i.id)).toEqual(["e"]);
  });

  it("avisa la recarga de nitrógeno con la última registrada", () => {
    const t = {
      id: "t1",
      nombre: "Termo 1",
      ubicacion: "Oficina",
      cadaDias: 30,
      recarga: "2026-10-01",
    };
    expect(termoStatus(t, [], "2026-11-05")).toMatchObject({
      proxima: "2026-10-31",
      faltan: -5,
      tone: "rojo",
    });
    const st = termoStatus(t, [{ termoId: "t1", fecha: "2026-11-01" }], "2026-11-05");
    expect(st).toMatchObject({
      ultima: "2026-11-01",
      proxima: "2026-12-01",
      faltan: 26,
      tone: "verde",
    });
    expect(termoStatus(t, [{ termoId: "t1", fecha: "2026-11-01" }], "2026-11-26").tone).toBe(
      "ambar",
    );
  });

  it("concepción por toro: cada servicio cuenta con su primer diagnóstico", () => {
    const ev = (tag: string, fecha: string, tipo: string, extra: object = {}) => ({
      tag,
      fecha,
      tipo,
      ...extra,
    });
    const f = fertilityBySire([
      ev("V1", "2026-01-01", "servicio", { macho: "Zeus" }),
      ev("V1", "2026-02-15", "dx", { resultado: "Vacía" }),
      ev("V1", "2026-03-01", "servicio", { macho: "Zeus" }),
      ev("V1", "2026-04-15", "dx", { resultado: "Preñada" }),
      ev("V2", "2026-03-01", "servicio", { macho: "Atlas" }),
      ev("V2", "2026-04-10", "dx", { resultado: "Preñada" }),
      // Sin diagnóstico todavía: no se cuenta como vacía.
      ev("V3", "2026-11-01", "servicio", { macho: "Atlas" }),
    ]);
    expect(f).toEqual([
      { toro: "Zeus", servicios: 2, diagnosticados: 2, prenadas: 1, concepcion: 50 },
      { toro: "Atlas", servicios: 2, diagnosticados: 1, prenadas: 1, concepcion: 100 },
    ]);
  });
});
