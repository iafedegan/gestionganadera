import { describe, expect, it } from "vitest";
import { scale, standing } from "./standing";

const peers = { scope: "region" as const, label: "Córdoba", n: 6, p25: 40, median: 50, p75: 60 };

describe("standing", () => {
  it("usa la dirección del indicador", () => {
    expect(standing(70, peers, "alto").tone).toBe("verde");
    expect(standing(30, peers, "alto").tone).toBe("rojo");
    // En el intervalo entre partos, menos días es mejor.
    expect(standing(30, peers, "bajo").tone).toBe("verde");
    expect(standing(55, peers, "alto").text).toContain("por encima de la mitad");
    expect(standing(55, peers, "bajo").text).toContain("por debajo de la mitad");
  });

  it("sin dato o sin grupo no opina", () => {
    expect(standing(null, peers, "alto").tone).toBe("gris");
    expect(standing(50, null, "alto").text).toContain("suficientes fincas");
  });

  it("la escala deja margen a ambos lados", () => {
    const at = scale([40, 60]);
    expect(at(40)).toBeGreaterThan(0);
    expect(at(60)).toBeLessThan(100);
    expect(at(50)).toBeCloseTo(50);
  });
});
