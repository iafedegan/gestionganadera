import { describe, expect, it } from "vitest";
import type { ModuleKey } from "../modules";
import {
  WIDGET,
  addWidget,
  available,
  cells,
  defaultLayout,
  moveWidget,
  nextSize,
  removeWidget,
  resizeWidget,
  sanitize,
  shortcutModules,
} from "./homeWidgets";

const all = () => true;
const noMoney = (m: ModuleKey) => m !== "economia";

describe("widgets del Inicio", () => {
  it("de entrada es el Inicio de siempre", () => {
    const l = defaultLayout(all);
    expect(l.health).toBe(true);
    expect(l.widgets.map((w) => w.kind)).toEqual([
      "animales",
      "leche",
      "prenadas",
      "plata",
      "clima",
      "avisos",
    ]);
    expect(cells(l)).toBe(6);
  });

  it("sin permiso de economía no aparece la plata ni se puede agregar", () => {
    expect(defaultLayout(noMoney).widgets.some((w) => w.kind === "plata")).toBe(false);
    const l = defaultLayout(noMoney);
    expect(available(l, noMoney).some((d) => d.kind === "plata")).toBe(false);
    // Aunque venga guardado de otro rol, se quita.
    const saved = { v: 1, health: true, widgets: [{ id: "x", kind: "plata", size: "s" }] };
    expect(sanitize(saved, noMoney).widgets).toEqual([]);
  });

  it("lo guardado se limpia: tipos desconocidos, repetidos y tamaños no permitidos", () => {
    const saved = {
      v: 1,
      health: false,
      widgets: [
        { id: "a", kind: "leche", size: "l" },
        { id: "b", kind: "leche", size: "s" },
        { id: "c", kind: "inventado", size: "s" },
        { id: "d", kind: "plata", size: "l" },
        { id: "e", kind: "atajo", size: "s", module: "sanidad" },
        { id: "f", kind: "atajo", size: "s", module: "sanidad" },
        { id: "g", kind: "atajo", size: "s", module: "inicio" },
        { id: "h", kind: "atajo", size: "s" },
        null,
      ],
    };
    const l = sanitize(saved, all);
    expect(l.health).toBe(false);
    expect(l.widgets).toEqual([
      { id: "a", kind: "leche", size: "l" },
      { id: "d", kind: "plata", size: "s" },
      { id: "e", kind: "atajo", size: "s", module: "sanidad" },
    ]);
  });

  it("algo dañado vuelve al Inicio de siempre", () => {
    expect(sanitize("basura", all)).toEqual(defaultLayout(all));
    expect(sanitize({ v: 2, widgets: [] }, all)).toEqual(defaultLayout(all));
    expect(sanitize({ v: 1 }, all)).toEqual(defaultLayout(all));
  });

  it("agregar no repite y respeta el tamaño", () => {
    let l = defaultLayout(all);
    l = addWidget(l, "leche");
    expect(l.widgets.filter((w) => w.kind === "leche")).toHaveLength(1);
    l = addWidget(l, "proyeccion", "l");
    expect(l.widgets.at(-1)).toMatchObject({ kind: "proyeccion", size: "l" });
    l = addWidget(l, "asistente", "l"); // No admite grande: queda pequeño.
    expect(l.widgets.at(-1)).toMatchObject({ kind: "asistente", size: "s" });
    l = addWidget(l, "atajo", "s", "sanidad");
    l = addWidget(l, "atajo", "s", "sanidad");
    l = addWidget(l, "atajo", "s");
    expect(l.widgets.filter((w) => w.kind === "atajo")).toHaveLength(1);
    expect(cells(l)).toBe(6 + 4 + 1 + 1);
  });

  it("mover, quitar y cambiar el tamaño", () => {
    let l = defaultLayout(all);
    l = moveWidget(l, "avisos", 0);
    expect(l.widgets[0]?.kind).toBe("avisos");
    l = moveWidget(l, "avisos", 99);
    expect(l.widgets.at(-1)?.kind).toBe("avisos");
    l = removeWidget(l, "plata");
    expect(l.widgets.some((w) => w.kind === "plata")).toBe(false);
    const leche = l.widgets.find((w) => w.kind === "leche");
    if (!leche) throw new Error("falta leche");
    expect(nextSize(leche)).toBe("m");
    l = resizeWidget(l, "leche", "l");
    expect(l.widgets.find((w) => w.kind === "leche")?.size).toBe("l");
    expect(nextSize({ ...leche, size: "l" })).toBe("s");
    // Un tamaño que el widget no admite no cambia nada.
    l = resizeWidget(l, "clima", "l");
    expect(l.widgets.find((w) => w.kind === "clima")?.size).toBe("s");
  });

  it("los atajos ofrecen solo módulos que el rol ve y aún no están", () => {
    const l = addWidget(defaultLayout(all), "atajo", "s", "sanidad");
    const mods: ModuleKey[] = ["inicio", "sanidad", "economia", "pasturas"];
    expect(shortcutModules(l, mods, noMoney)).toEqual(["pasturas"]);
  });

  it("cada widget del catálogo tiene al menos un tamaño", () => {
    for (const d of Object.values(WIDGET)) expect(d.sizes.length).toBeGreaterThan(0);
  });
});
