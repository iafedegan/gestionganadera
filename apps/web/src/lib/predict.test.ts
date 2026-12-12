import { describe, expect, it } from "vitest";
import {
  type ClimateDay,
  type PAnimal,
  type PEvent,
  type PredictInput,
  dayNum,
  dayStr,
  daysToTarget,
  forecastGrowth,
  forecastMilk,
  forecastRepro,
} from "./predict";
import { auc, logistic, normalQuantile, ols } from "./stats";

/** Generador pseudoaleatorio reproducible (mulberry32) y normal por Box-Muller. */
function rng(seed: number) {
  let a = seed;
  const u = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const n = () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  return { u, n };
}

const TODAY = "2026-12-10";
const T = dayNum(TODAY);
const RULES = {
  bovino: { gestacion: 283, lactanciaDias: 305, esperaVoluntaria: 50 },
  bufalino: { gestacion: 315, lactanciaDias: 270, esperaVoluntaria: 60 },
};

function climate(days: number, seed = 7): ClimateDay[] {
  const r = rng(seed);
  const out: ClimateDay[] = [];
  for (let d = -days; d <= 16; d++) {
    // Estaciones: ITH entre ~64 y ~80, con lluvia que baja cuando hace más calor.
    const thi = 72 + 7 * Math.sin((2 * Math.PI * d) / 120) + r.n() * 1.5;
    out.push({
      date: dayStr(T + d),
      thi,
      tMax: 30,
      rain: Math.max(0, 6 - (thi - 72) * 0.6 + r.n()),
      ...(d > 0 ? { forecast: true } : {}),
    });
  }
  return out;
}

describe("herramientas numéricas", () => {
  it("mínimos cuadrados recupera una recta y la logística ordena bien", () => {
    const r = rng(1);
    const x = Array.from({ length: 200 }, () => r.u() * 10);
    const fit = ols(
      x.map((v) => [1, v]),
      x.map((v) => 3 + 2 * v + r.n() * 0.5),
    );
    expect(fit?.coef[0]).toBeCloseTo(3, 0);
    expect(fit?.coef[1]).toBeCloseTo(2, 1);
    const ys = x.map((v) => (r.u() < 1 / (1 + Math.exp(-(v - 5))) ? 1 : 0));
    const lg = logistic(
      x.map((v) => [1, v]),
      ys,
    );
    expect(lg?.coef[1]).toBeGreaterThan(0.6);
    expect(auc(x, ys)).toBeGreaterThan(0.8);
    expect(normalQuantile(0.975)).toBeCloseTo(1.96, 2);
    expect(normalQuantile(0.1)).toBeCloseTo(-1.2816, 3);
  });
});

describe("leche: curva de Wood con estrés calórico", () => {
  const r = rng(42);
  const clim = climate(220);
  const thiOf = new Map(clim.map((c) => [dayNum(c.date), c.thi]));
  const animals: PAnimal[] = [];
  const events: PEvent[] = [];
  for (let i = 0; i < 24; i++) {
    const tag = `V-${i}`;
    animals.push({ tag, species: "bovino", sex: "hembra", category: "Vaca", ageDays: 1800 });
    const parto = T - 30 - i * 6;
    events.push({ tag, type: "parto", date: dayStr(parto), data: {} });
    const a = Math.log(12 + r.u() * 8);
    for (let day = parto + 3; day <= T; day++) {
      const t = day - parto;
      const heat = Math.max(0, (thiOf.get(day) ?? 70) - 72);
      let ln = a + 0.22 * Math.log(t) - 0.004 * t - 0.015 * heat + r.n() * 0.05;
      // Una vaca enferma: cae a la mitad los últimos tres días.
      if (i === 5 && day > T - 3) ln += Math.log(0.5);
      events.push({ tag, type: "leche", date: dayStr(day), data: { liters: Math.exp(ln) } });
    }
  }
  const input: PredictInput = { today: TODAY, animals, events, climate: clim, rules: RULES };
  const f = forecastMilk(input);

  it("recupera la forma de la curva y el efecto del calor", () => {
    expect(f.params?.kind).toBe("wood");
    expect(f.params?.b).toBeGreaterThan(0.17);
    expect(f.params?.b).toBeLessThan(0.27);
    expect(f.params?.c).toBeGreaterThan(0.003);
    expect(f.params?.c).toBeLessThan(0.005);
    expect(f.params?.heat).toBeLessThan(-0.011);
    expect(f.params?.heat).toBeGreaterThan(-0.019);
    expect(f.params?.heatEstimated).toBe(true);
  });

  it("se prueba sin los últimos 14 días y acierta el total del hato", () => {
    expect(f.backtest).not.toBeNull();
    // Con un ruido del 5 % por vaca, el total del hato debe errar menos del 5 %.
    expect(f.backtest?.mape).toBeLessThan(5);
  });

  it("pronostica 30 días con intervalo y detecta la vaca que cayó", () => {
    expect(f.herd.next30).toBeGreaterThan(0);
    expect(f.herd.low30).toBeLessThan(f.herd.next30);
    expect(f.herd.high30).toBeGreaterThan(f.herd.next30);
    const sick = f.cows.find((c) => c.tag === "V-5");
    expect(sick?.anomaly).toBe(true);
    expect(f.cows.filter((c) => c.anomaly).map((c) => c.tag)).toEqual(["V-5"]);
    expect(f.cows[0]?.tag).toBe("V-5");
  });

  it("sin datos suficientes no inventa una curva", () => {
    const few = forecastMilk({ ...input, events: events.slice(0, 20) });
    expect(few.params).toBeNull();
    expect(few.backtest).toBeNull();
  });
});

describe("reproducción: probabilidad de preñez", () => {
  const r = rng(9);
  const clim = climate(700, 3);
  const thiOf = new Map(clim.map((c) => [dayNum(c.date), c.thi]));
  const animals: PAnimal[] = [];
  const events: PEvent[] = [];
  for (let i = 0; i < 160; i++) {
    const tag = `R-${i}`;
    animals.push({ tag, species: "bovino", sex: "hembra", category: "Vaca", ageDays: 2000 });
    const parto = T - 640 + Math.floor(r.u() * 300);
    events.push({ tag, type: "parto", date: dayStr(parto), data: {} });
    const s = parto + 50 + Math.floor(r.u() * 90);
    let heat = 0;
    for (let d = s - 21; d < s; d++) heat += thiOf.get(d) ?? 70;
    heat = Math.max(0, heat / 21 - 73);
    const ai = r.u() < 0.6;
    // Verdad: el calor baja mucho la preñez; la inseminación la sube un poco.
    const p = 1 / (1 + Math.exp(-(0.1 + (ai ? 0.3 : 0) - 0.9 * heat)));
    const preg = r.u() < p;
    events.push({ tag, type: "servicio", date: dayStr(s), data: { via: ai ? "IA" : "Monta" } });
    events.push({
      tag,
      type: "dx",
      date: dayStr(s + 35),
      data: { result: preg ? "Preñada" : "Vacía" },
    });
  }
  // Vacas abiertas hoy.
  for (let i = 0; i < 5; i++) {
    const tag = `A-${i}`;
    animals.push({ tag, species: "bovino", sex: "hembra", category: "Vaca", ageDays: 1500 });
    events.push({ tag, type: "parto", date: dayStr(T - 80 - i * 10), data: {} });
  }
  const f = forecastRepro({ today: TODAY, animals, events, climate: clim, rules: RULES });

  it("ajusta el modelo, lo valida y encuentra el efecto del calor", () => {
    expect(f.model).not.toBeNull();
    expect(f.model?.n).toBe(160);
    expect(f.model?.auc).toBeGreaterThan(0.6);
    const heat = f.model?.factors.find((x) => x.name === "Calor en los 21 días previos");
    expect(heat?.oddsRatio).toBeLessThan(0.7);
    // Lo que no varía en los datos (aquí todos los servicios son después de 45 días) no se muestra.
    expect(f.model?.factors.map((x) => x.name)).not.toContain("Servicio antes de 45 días");
  });

  it("da la probabilidad de las abiertas y deja por fuera las preñadas", () => {
    const tags = new Set(f.open.map((o) => o.tag));
    for (const t of ["A-0", "A-1", "A-2", "A-3", "A-4"]) expect(tags.has(t)).toBe(true);
    const result = (tag: string) =>
      events.find((e) => e.tag === tag && e.type === "dx")?.data.result as string;
    for (const t of tags) if (t.startsWith("R-")) expect(result(t)).toBe("Vacía");
    expect([...tags].some((t) => t.startsWith("R-"))).toBe(true);
    for (const o of f.open) {
      expect(o.pToday).toBeGreaterThan(0);
      expect(o.pToday).toBeLessThan(1);
      expect(o.low).toBeLessThanOrEqual(o.pToday);
      expect(o.high).toBeGreaterThanOrEqual(o.pToday);
    }
  });

  it("con pocos servicios usa la tasa observada, sin modelo", () => {
    const small = forecastRepro({
      today: TODAY,
      animals,
      events: events.filter((e) => /^R-\d$/.test(e.tag)),
      climate: clim,
      rules: RULES,
    });
    expect(small.model).toBeNull();
  });
});

describe("crecimiento: ganancia diaria con encogimiento", () => {
  const r = rng(5);
  const animals: PAnimal[] = [];
  const events: PEvent[] = [];
  for (let i = 0; i < 30; i++) {
    const tag = `N-${i}`;
    animals.push({ tag, species: "bovino", sex: "macho", category: "Novillo", ageDays: 500 });
    const g = 0.6 + r.n() * 0.1;
    for (let k = 0; k < 5; k++) {
      const day = T - 150 + k * 30;
      events.push({
        tag,
        type: "peso",
        date: dayStr(day),
        data: { kg: 250 + g * (day - (T - 150)) + r.n() * 4 },
      });
    }
  }
  animals.push({
    tag: "N-UNO",
    species: "bovino",
    sex: "macho",
    category: "Novillo",
    ageDays: 400,
  });
  events.push({ tag: "N-UNO", type: "peso", date: dayStr(T - 10), data: { kg: 300 } });
  const f = forecastGrowth({ today: TODAY, animals, events, climate: [], rules: RULES });

  it("estima la ganancia del grupo y la de cada animal", () => {
    const grp = f.groups.find((g) => g.key === "Bovinos · Novillo");
    expect(grp?.gdp).toBeGreaterThan(0.55);
    expect(grp?.gdp).toBeLessThan(0.65);
    const one = f.animals.find((a) => a.tag === "N-UNO");
    expect(one?.fromGroup).toBe(true);
    expect(one?.gdp).toBeCloseTo(grp?.gdp ?? 0, 5);
    expect(one?.in30).toBeGreaterThan(300);
  });

  it("calcula los días para llegar al peso meta", () => {
    const a = f.animals.find((x) => x.tag === "N-UNO");
    if (!a) throw new Error("falta N-UNO");
    const d = daysToTarget(a, 450, TODAY);
    expect(d).toBeGreaterThan(200);
    expect(daysToTarget({ ...a, gdp: 0 }, 450, TODAY)).toBeNull();
  });
});
