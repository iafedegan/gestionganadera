import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FarmProfile } from "../src/index";

const base = {
  level: "completo",
  goals: ["reproduccion"],
  focus: "carne",
  heads: 120,
  cows: 60,
  areaHa: 200,
  system: "rotacional",
  records: "cuaderno",
  breeding: "monta",
  pregCheck: "nunca",
  vet: "cuando_enferma",
  knowsCost: "no",
};

describe("mensajes de validación", () => {
  it("el tiempo entre partos dice en qué unidad va y qué rango acepta", () => {
    const r = FarmProfile.safeParse({ ...base, calvingIntervalMonths: 2 });
    expect(r.success).toBe(false);
    const issue = r.success
      ? null
      : r.error.issues.find((i) => i.path[0] === "calvingIntervalMonths");
    expect(issue?.message).toContain("meses, entre 9 y 36");
  });

  it("lo que no trae mensaje propio sale en español, nunca en inglés", () => {
    const msg = (schema: z.ZodTypeAny, v: unknown) => {
      const r = schema.safeParse(v);
      return r.success ? "" : (r.error.issues[0]?.message ?? "");
    };
    expect(msg(z.number().min(9), 2)).toBe("Debe ser mayor o igual a 9.");
    expect(msg(z.number().max(1500), 2000)).toBe("Debe ser menor o igual a 1.500.");
    expect(msg(z.string().min(3), "a")).toBe("Escriba al menos 3 letras.");
    expect(msg(z.object({ a: z.string() }), {})).toBe("Falta este dato.");
    expect(msg(z.enum(["si", "no"]), "tal vez")).toBe("Elija una de las opciones.");
    expect(msg(z.string().email(), "x")).toBe("El correo no es válido.");
  });
});
