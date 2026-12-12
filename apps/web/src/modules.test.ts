import { describe, expect, it } from "vitest";
import { type ModuleKey, modulesFor, splitMenu } from "./modules";

const keys = (role: Parameters<typeof modulesFor>[0]) => modulesFor(role).map((m) => m.key);
const ECOSISTEMA: ModuleKey[] = ["noticias", "tienda", "comunidad"];

describe("menú por perfil", () => {
  it("el veterinario ve su trabajo clínico, no potreros, expediente, bosque ni el gremio", () => {
    expect(keys("veterinario")).toEqual([
      "inicio",
      "proyeccion",
      "comparacion",
      "prediccion",
      "animales",
      "produccion",
      "reproduccion",
      "sanidad",
      "asistencia",
      "configuracion",
    ]);
  });

  it("nadie del equipo de campo ve costos ni la gestión de la empresa", () => {
    for (const r of ["mayordomo", "veterinario", "operario", "tecnico"] as const) {
      const k = keys(r);
      for (const m of ["economia", "contabilidad", "ventas", "personal", "activos"] as const)
        expect(k).not.toContain(m);
      for (const m of ECOSISTEMA) expect(k).not.toContain(m);
    }
  });

  it("el mayordomo maneja potreros y bodega; el operario anota el día y se capacita", () => {
    expect(keys("mayordomo")).toEqual(expect.arrayContaining(["pasturas", "compras"]));
    expect(keys("operario")).toEqual(expect.arrayContaining(["produccion", "capacitacion"]));
    expect(keys("operario")).not.toContain("compras");
    expect(keys("operario")).not.toContain("proyeccion");
    expect(keys("mayordomo")).toContain("proyeccion");
  });

  it("el administrador ve la economía y la gestión; el dueño, todo", () => {
    expect(keys("admin_entidad")).toEqual(
      expect.arrayContaining(["economia", "ventas", "compras", "personal", "noticias"]),
    );
    expect(keys("propietario")).toHaveLength(23);
  });
});

describe("modo sencillo del menú", () => {
  const split = (role: Parameters<typeof modulesFor>[0]) => {
    const r = splitMenu(modulesFor(role), role);
    return { main: r.main.map((m) => m.key), more: r.more.map((m) => m.key) };
  };

  it("el dueño ve primero lo del día a día y lo demás queda en «Más herramientas»", () => {
    const r = split("propietario");
    expect(r.main).toEqual([
      "inicio",
      "animales",
      "produccion",
      "reproduccion",
      "sanidad",
      "economia",
      "configuracion",
    ]);
    expect(r.more).toContain("comparacion");
    expect(r.more).toContain("contabilidad");
    // Nada se pierde: lo esencial más lo plegado es todo lo que puede ver.
    expect(r.main.length + r.more.length).toBe(modulesFor("propietario").length);
  });

  it("cada rol conserva a la vista sus accesos fijos", () => {
    expect(split("tecnico").main).toEqual(
      expect.arrayContaining(["expediente", "asistencia", "animales"]),
    );
    expect(split("mayordomo").main).toContain("pasturas");
    // Lo que el rol no puede ver no aparece ni plegado.
    expect([...split("operario").main, ...split("operario").more]).not.toContain("economia");
  });
});
