import {
  type Mat,
  type Vec,
  auc,
  brier,
  lag1,
  logistic,
  mape,
  mean,
  normalQuantile,
  ols,
  sum,
  variance,
} from "./stats";

/**
 * Modelos predictivos de la finca. Todo se ajusta con los datos de la propia finca, en el
 * dispositivo, y cada modelo se prueba contra sus propios registros antes de mostrar un número.
 *
 * - Leche: curva de lactancia de Wood (1967), y = a·tᵇ·e^(−c·t), con efecto de estrés calórico
 *   lineal por encima de ITH 72 (Ravagnolo y Misztal, 2000) y un nivel propio por vaca encogido
 *   hacia el del hato cuando la vaca tiene pocos datos.
 * - Reproducción: regresión logística penalizada de la probabilidad de preñez por servicio con
 *   días posparto, número de servicio, inseminación, primer parto y estrés calórico en los 21 días
 *   previos (umbral ITH 73, Schüller y otros, 2014).
 * - Crecimiento: ganancia diaria por animal estimada con mínimos cuadrados y encogida hacia la de
 *   su grupo (Bayes empírico), con el efecto de la lluvia cuando hay datos para estimarlo.
 */

export type Species = "bovino" | "bufalino";

export interface PAnimal {
  tag: string;
  species: Species;
  sex: "hembra" | "macho";
  /** Categoría para mostrar (Vaca, Novilla, Ternero…). */
  category: string;
  /** Días de edad, o null si no se conoce la fecha de nacimiento. */
  ageDays: number | null;
}

export interface PEvent {
  tag: string;
  type: string;
  date: string;
  data: Record<string, unknown>;
}

export interface ClimateDay {
  date: string;
  /** ITH con temperatura máxima y humedad mínima del día. */
  thi: number;
  rain: number;
  tMax: number;
  /** true si es pronóstico (aún no ocurre). */
  forecast?: boolean;
}

export interface SpeciesRules {
  gestacion: number;
  lactanciaDias: number;
  esperaVoluntaria: number;
}

export interface PredictInput {
  today: string;
  animals: PAnimal[];
  events: PEvent[];
  climate: ClimateDay[];
  rules: Record<Species, SpeciesRules>;
  /** Días de lactancia en que la finca seca a cada vaca, si los definió. */
  dryOffDays?: (tag: string) => number | null;
}

/* ───────────── Fechas ───────────── */

const DAY = 864e5;
export const dayNum = (d: string) => Math.round(Date.parse(`${d}T12:00:00Z`) / DAY);
export const dayStr = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

/* ───────────── Clima ───────────── */

export const THI_MILK = 72;
export const THI_REPRO = 73;
/** Pérdida proporcional de leche por unidad de ITH sobre 72 cuando la finca no tiene datos para estimarla (≈1 %). */
export const HEAT_PRIOR = -0.01;

class ClimateIndex {
  private byDay = new Map<number, ClimateDay>();
  readonly recentThi: number | null;
  readonly recentRain: number | null;
  constructor(days: ClimateDay[], today: number) {
    for (const d of days) this.byDay.set(dayNum(d.date), d);
    const last30 = [...this.byDay.entries()]
      .filter(([n, d]) => n <= today && n > today - 30 && !d.forecast)
      .map(([, d]) => d);
    this.recentThi = last30.length >= 10 ? mean(last30.map((d) => d.thi)) : null;
    this.recentRain = last30.length >= 10 ? mean(last30.map((d) => d.rain)) : null;
  }
  get(n: number): ClimateDay | undefined {
    return this.byDay.get(n);
  }
  /** ITH del día; fuera de lo conocido, el promedio de los últimos 30 días (referencia de la época). */
  thiOr(n: number): number | null {
    return this.byDay.get(n)?.thi ?? this.recentThi;
  }
  meanThi(from: number, to: number): { value: number; coverage: number } | null {
    const xs: number[] = [];
    for (let n = from; n <= to; n++) {
      const d = this.byDay.get(n);
      if (d) xs.push(d.thi);
    }
    const span = to - from + 1;
    return xs.length ? { value: mean(xs), coverage: xs.length / span } : null;
  }
  meanRain(from: number, to: number): { value: number; coverage: number } | null {
    const xs: number[] = [];
    for (let n = from; n <= to; n++) {
      const d = this.byDay.get(n);
      if (d) xs.push(d.rain);
    }
    const span = to - from + 1;
    return xs.length ? { value: mean(xs), coverage: xs.length / span } : null;
  }
  get size() {
    return this.byDay.size;
  }
}

const hs = (thiV: number | null | undefined, threshold = THI_MILK) =>
  thiV === null || thiV === undefined ? 0 : Math.max(0, thiV - threshold);

/* ───────────── Datos por animal ───────────── */

interface Timeline {
  partos: number[];
  secados: number[];
  services: { day: number; via: string }[];
  dx: { day: number; result: string }[];
  celos: number[];
  abortos: number[];
}

function timelines(events: PEvent[]): Map<string, Timeline> {
  const out = new Map<string, Timeline>();
  const get = (tag: string) => {
    let t = out.get(tag);
    if (!t) {
      t = { partos: [], secados: [], services: [], dx: [], celos: [], abortos: [] };
      out.set(tag, t);
    }
    return t;
  };
  for (const e of events) {
    const n = dayNum(e.date);
    if (e.type === "parto") get(e.tag).partos.push(n);
    else if (e.type === "secado") get(e.tag).secados.push(n);
    else if (e.type === "servicio")
      get(e.tag).services.push({ day: n, via: String(e.data.via ?? "") });
    else if (e.type === "dx") get(e.tag).dx.push({ day: n, result: String(e.data.result ?? "") });
    else if (e.type === "celo") get(e.tag).celos.push(n);
    else if (e.type === "aborto") get(e.tag).abortos.push(n);
  }
  for (const t of out.values()) {
    t.partos.sort((a, b) => a - b);
    t.secados.sort((a, b) => a - b);
    t.services.sort((a, b) => a.day - b.day);
    t.dx.sort((a, b) => a.day - b.day);
    t.celos.sort((a, b) => a - b);
  }
  return out;
}

const lastBefore = (xs: number[], n: number) => {
  let r: number | null = null;
  for (const x of xs) if (x <= n) r = x;
  return r;
};

/* ═════════════════════════ LECHE ═════════════════════════ */

interface MilkRec {
  tag: string;
  day: number;
  liters: number;
  /** Días en leche; null si no se conoce el parto. */
  del: number | null;
  lact: string;
}

export interface MilkParams {
  kind: "wood" | "declive";
  b: number;
  c: number;
  /** Cambio proporcional por unidad de ITH sobre 72 (en logaritmo). */
  heat: number;
  heatEstimated: boolean;
  sigma: number;
  rho: number;
  alpha: Map<string, number>;
  alphaHerd: number;
  nObs: number;
  nCows: number;
  r2: number;
}

function milkRecords(events: PEvent[], tl: Map<string, Timeline>): MilkRec[] {
  const agg = new Map<string, MilkRec>();
  for (const e of events) {
    if (e.type !== "leche") continue;
    const liters = Number(e.data.liters);
    if (!(liters > 0)) continue;
    const day = dayNum(e.date);
    const key = `${e.tag}|${day}`;
    const prev = agg.get(key);
    if (prev) {
      prev.liters += liters;
      continue;
    }
    const parto = lastBefore(tl.get(e.tag)?.partos ?? [], day);
    agg.set(key, {
      tag: e.tag,
      day,
      liters,
      del: parto === null ? null : Math.max(1, day - parto),
      lact: `${e.tag}|${parto ?? "x"}`,
    });
  }
  return [...agg.values()].sort((a, b) => a.day - b.day);
}

/**
 * Ajuste por efectos fijos de cada lactancia: se resta el promedio de cada lactancia y se estiman
 * la forma de la curva (b, c) y el efecto del calor con todas juntas; luego el nivel de cada una.
 */
export function fitMilk(recs: MilkRec[], climate: ClimateIndex): MilkParams | null {
  const usable = recs.filter((r) => r.del !== null && r.del <= 700);
  const withClimate = usable.filter((r) => climate.get(r.day)).length;
  const heatOn = usable.length > 0 && withClimate / usable.length >= 0.7;
  const groups = new Map<string, MilkRec[]>();
  for (const r of usable) {
    const g = groups.get(r.lact) ?? [];
    g.push(r);
    groups.set(r.lact, g);
  }
  const multi = [...groups.values()].filter((g) => g.length >= 3);
  const n = sum(multi.map((g) => g.length));
  if (n < 30) return null;

  const rows: Mat = [];
  const ys: Vec = [];
  const meta: { lact: string; tag: string; day: number; lny: number; x: Vec }[] = [];
  const means = new Map<string, { y: number; x: Vec }>();
  for (const g of multi) {
    const xs = g.map((r) => [
      Math.log(r.del as number),
      -(r.del as number),
      heatOn ? hs(climate.get(r.day)?.thi) : 0,
    ]);
    const ly = g.map((r) => Math.log(r.liters));
    const mx = [0, 1, 2].map((j) => mean(xs.map((x) => x[j] as number)));
    const my = mean(ly);
    means.set(g[0]?.lact as string, { y: my, x: mx });
    g.forEach((r, i) => {
      const x = xs[i] as Vec;
      rows.push(x.map((v, j) => v - (mx[j] as number)));
      ys.push((ly[i] as number) - my);
      meta.push({ lact: r.lact, tag: r.tag, day: r.day, lny: ly[i] as number, x });
    });
  }
  // El calor se penaliza hacia la referencia: con poca variación de ITH manda la literatura.
  const fitW = ols(rows, ys, { ridge: [0, 0, 40], prior: [0, 0, HEAT_PRIOR] });
  let kind: MilkParams["kind"] = "wood";
  let b = fitW?.coef[0] ?? Number.NaN;
  let c = fitW?.coef[1] ?? Number.NaN;
  let heat = heatOn ? (fitW?.coef[2] ?? HEAT_PRIOR) : HEAT_PRIOR;
  const peak = b / c;
  const woodOk = fitW && b > 0 && b < 1.5 && c > 0 && c < 0.03 && peak >= 5 && peak <= 150;
  let fit = fitW;
  if (!woodOk) {
    // Sin datos del comienzo de la lactancia la forma no se identifica: declive exponencial.
    kind = "declive";
    const fitD = ols(
      rows.map((r) => [r[1] as number, r[2] as number]),
      ys,
      { ridge: [0, 40], prior: [0, HEAT_PRIOR] },
    );
    b = 0;
    c =
      fitD && (fitD.coef[0] as number) > 0 && (fitD.coef[0] as number) < 0.02
        ? (fitD.coef[0] as number)
        : 0.0025;
    heat = heatOn ? (fitD?.coef[1] ?? HEAT_PRIOR) : HEAT_PRIOR;
    fit = fitD;
  }
  if (!fit) return null;
  heat = Math.max(-0.05, Math.min(0, heat));

  // Nivel de cada lactancia, encogido hacia el del hato según cuántos datos tiene.
  const raw = new Map<string, { a: number; n: number; tag: string }>();
  for (const g of multi) {
    const m = means.get(g[0]?.lact as string);
    if (!m) continue;
    const a = m.y - b * (m.x[0] as number) - c * (m.x[1] as number) - heat * (m.x[2] as number);
    raw.set(g[0]?.lact as string, { a, n: g.length, tag: g[0]?.tag as string });
  }
  const herdA =
    sum([...raw.values()].map((r) => r.a * r.n)) / sum([...raw.values()].map((r) => r.n));
  const alpha = new Map<string, number>();
  for (const [lact, r] of raw) alpha.set(lact, herdA + ((r.a - herdA) * r.n) / (r.n + 3));

  // Residuos y su autocorrelación dentro de cada vaca.
  const resid = new Map<string, number[]>();
  for (const m of meta) {
    const a = alpha.get(m.lact) ?? herdA;
    const pred = a + b * (m.x[0] as number) + c * (m.x[1] as number) + heat * (m.x[2] as number);
    const list = resid.get(m.lact) ?? [];
    list.push(m.lny - pred);
    resid.set(m.lact, list);
  }
  const allRes = [...resid.values()].flat();
  const dof = Math.max(1, allRes.length - multi.length - 3);
  const sigma = Math.sqrt(sum(allRes.map((r) => r * r)) / dof);
  const rhos = [...resid.values()].filter((r) => r.length >= 5).map(lag1);
  const lnys = meta.map((m) => m.lny);
  const sst = sum(lnys.map((v) => (v - mean(lnys)) ** 2));
  return {
    kind,
    b,
    c,
    heat,
    heatEstimated: heatOn,
    sigma,
    rho: rhos.length ? Math.max(0, mean(rhos)) : 0.5,
    alpha,
    alphaHerd: herdA,
    nObs: n,
    nCows: new Set(multi.map((g) => g[0]?.tag)).size,
    r2: sst > 0 ? 1 - sum(allRes.map((r) => r * r)) / sst : 0,
  };
}

const lnCurve = (p: MilkParams, a: number, del: number, heatUnits: number) =>
  a + p.b * Math.log(Math.max(1, del)) - p.c * del + p.heat * heatUnits;

export interface CowMilk {
  tag: string;
  del: number | null;
  last7: number;
  /** Litros esperados en los próximos 30 días y su intervalo del 80 %. */
  next30: number;
  low30: number;
  high30: number;
  /** Día de lactancia en que la curva de esta vaca toca su pico (Wood: b/c). */
  peakDel: number | null;
  /** Litros por día esperados hoy según el modelo. */
  expectedToday: number;
  /** Producción de los últimos días frente a la esperada (z en escala logarítmica). */
  zRecent: number | null;
  anomaly: boolean;
  dryOffIn: number | null;
}

export interface MilkForecast {
  params: MilkParams | null;
  cows: CowMilk[];
  herd: {
    next30: number;
    low30: number;
    high30: number;
    perDayNow: number;
    series: {
      date: string;
      observed: number | null;
      expected: number;
      low: number;
      high: number;
    }[];
  };
  backtest: { mape: number; days: number; cows: number } | null;
  heat: { hotDays: number; litersLost: number; days: { date: string; thi: number }[] };
}

/** Pronóstico de cada vaca en ordeño y del hato. */
export function forecastMilk(input: PredictInput): MilkForecast {
  const today = dayNum(input.today);
  const tl = timelines(input.events);
  const climate = new ClimateIndex(input.climate, today);
  const recs = milkRecords(input.events, tl);
  const params = fitMilk(recs, climate);
  const animals = new Map(input.animals.map((a) => [a.tag, a]));
  const z = normalQuantile(0.9);

  const recent = recs.filter((r) => r.day > today - 14);
  const milkingTags = [...new Set(recent.map((r) => r.tag))].filter((tag) => {
    const t = tl.get(tag);
    const lastSecado = lastBefore(t?.secados ?? [], today);
    const lastParto = lastBefore(t?.partos ?? [], today);
    return !(lastSecado !== null && (lastParto === null || lastSecado > lastParto));
  });

  const herdDaily = new Map<number, { e: number; v: number }>();
  const cows: CowMilk[] = [];
  let lostHeat = 0;
  for (const tag of milkingTags) {
    const a = animals.get(tag);
    const species: Species = a?.species ?? "bovino";
    const t = tl.get(tag);
    const parto = lastBefore(t?.partos ?? [], today);
    const delToday = parto === null ? null : today - parto;
    const mine = recs.filter((r) => r.tag === tag);
    const last7 = mine.filter((r) => r.day > today - 7);
    const level7 = last7.length ? mean(last7.map((r) => r.liters)) : 0;
    const dryAt = input.dryOffDays?.(tag) ?? input.rules[species].lactanciaDias;
    const dryOffIn = delToday === null ? null : Math.max(0, dryAt - delToday);

    // Nivel propio: el de la lactancia si se ajustó; si no, se ancla a lo que da hoy.
    const lact = `${tag}|${parto ?? "x"}`;
    let alpha: number | null = params ? (params.alpha.get(lact) ?? null) : null;
    if (params && alpha === null && last7.length > 0) {
      const anchors = last7.map(
        (r) =>
          Math.log(r.liters) -
          (r.del === null
            ? params.heat * hs(climate.get(r.day)?.thi)
            : lnCurve(params, 0, r.del, hs(climate.get(r.day)?.thi))),
      );
      alpha = mean(anchors);
    }

    const sigma = params?.sigma ?? 0.12;
    const s2 = Math.exp(sigma * sigma) - 1;
    const rho = params?.rho ?? 0.5;
    const daily: number[] = [];
    for (let d = 1; d <= 60; d++) {
      const day = today + d;
      const del = delToday === null ? null : delToday + d;
      if (dryOffIn !== null && d > dryOffIn) {
        daily.push(0);
        continue;
      }
      const hu = hs(climate.thiOr(day));
      let mu: number;
      if (params && alpha !== null && del !== null) mu = lnCurve(params, alpha, del, hu);
      else if (level7 > 0)
        mu = Math.log(level7) - (params?.c ?? 0.0025) * d + (params?.heat ?? HEAT_PRIOR) * hu;
      else {
        daily.push(0);
        continue;
      }
      const ev = Math.exp(mu + (sigma * sigma) / 2);
      daily.push(ev);
      if (d <= 16 && hu > 0)
        lostHeat +=
          (ev * (1 - Math.exp((params?.heat ?? HEAT_PRIOR) * hu))) /
          Math.exp((params?.heat ?? HEAT_PRIOR) * hu);
    }
    const next30 = sum(daily.slice(0, 30));
    // Varianza de la suma con errores correlacionados día a día (AR(1) con ρ estimado).
    let v30 = 0;
    for (let i = 0; i < 30; i++)
      for (let j = 0; j < 30; j++)
        v30 += (daily[i] as number) * (daily[j] as number) * s2 * rho ** Math.abs(i - j);
    daily.forEach((ev, i) => {
      const day = today + i + 1;
      const h = herdDaily.get(day) ?? { e: 0, v: 0 };
      h.e += ev;
      h.v += ev * ev * s2;
      herdDaily.set(day, h);
    });

    // Caída anormal: cada vaca se compara consigo misma. Sus residuos de las dos semanas
    // anteriores fijan su «normal» frente a la curva; se marca si dos de los tres últimos días
    // quedan más de 2,5 desviaciones por debajo y la caída pasa del 15 %.
    let zRecent: number | null = null;
    let anomaly = false;
    let expectedToday = level7;
    if (params && alpha !== null && delToday !== null) {
      const a0 = alpha;
      expectedToday = Math.exp(lnCurve(params, a0, delToday, hs(climate.thiOr(today))));
      const res = (r: MilkRec) =>
        Math.log(r.liters) - lnCurve(params, a0, r.del as number, hs(climate.get(r.day)?.thi));
      const base = mine
        .filter((r) => r.del !== null && r.day <= today - 3 && r.day > today - 17)
        .map(res);
      const last3 = mine.filter((r) => r.day > today - 3 && r.del !== null).map(res);
      if (base.length >= 5 && last3.length >= 2) {
        const m0 = mean(base);
        const s0 = Math.max(Math.sqrt(variance(base)), sigma * 0.5);
        const zs = last3.map((v) => (v - m0) / s0);
        zRecent = mean(zs);
        anomaly = zs.filter((v) => v < -2.5).length >= 2 && Math.exp(mean(last3) - m0) < 0.85;
        // Lo esperado para esta vaca es su curva corregida por su propio nivel reciente.
        expectedToday *= Math.exp(m0);
      }
    }
    cows.push({
      tag,
      del: delToday,
      last7: level7,
      next30,
      low30: Math.max(0, next30 - z * Math.sqrt(v30)),
      high30: next30 + z * Math.sqrt(v30),
      peakDel: params && params.kind === "wood" ? Math.round(params.b / params.c) : null,
      expectedToday,
      zRecent,
      anomaly,
      dryOffIn,
    });
  }

  const totalVar = sum(cows.map((c) => ((c.high30 - c.next30) / z) ** 2));
  const herdNext30 = sum(cows.map((c) => c.next30));
  const observedByDay = new Map<number, number>();
  for (const r of recs) observedByDay.set(r.day, (observedByDay.get(r.day) ?? 0) + r.liters);
  const series: MilkForecast["herd"]["series"] = [];
  for (let d = -45; d <= 0; d++) {
    const o = observedByDay.get(today + d);
    if (o !== undefined)
      series.push({ date: dayStr(today + d), observed: o, expected: o, low: o, high: o });
  }
  for (let d = 1; d <= 60; d++) {
    const h = herdDaily.get(today + d) ?? { e: 0, v: 0 };
    const sd = Math.sqrt(h.v);
    series.push({
      date: dayStr(today + d),
      observed: null,
      expected: h.e,
      low: Math.max(0, h.e - z * sd),
      high: h.e + z * sd,
    });
  }

  const hotDays = input.climate
    .filter((c) => c.forecast && dayNum(c.date) > today && c.thi >= THI_MILK)
    .map((c) => ({ date: c.date, thi: c.thi }));

  return {
    params,
    cows: cows.sort((a, b) => Number(b.anomaly) - Number(a.anomaly) || b.next30 - a.next30),
    herd: {
      next30: herdNext30,
      low30: Math.max(0, herdNext30 - z * Math.sqrt(totalVar)),
      high30: herdNext30 + z * Math.sqrt(totalVar),
      perDayNow: sum(cows.map((c) => c.last7)),
      series,
    },
    backtest: backtestMilk(recs, climate, today),
    heat: { hotDays: hotDays.length, litersLost: lostHeat, days: hotDays },
  };
}

/**
 * Prueba honesta: se ajusta el modelo sin los últimos 14 días y se predice cada vaca en esos días
 * con el clima que hubo. Se compara el total diario del hato predicho con el real.
 */
export function backtestMilk(
  recs: MilkRec[],
  climate: ClimateIndex,
  today: number,
): MilkForecast["backtest"] {
  const cut = today - 14;
  const train = recs.filter((r) => r.day <= cut);
  const test = recs.filter((r) => r.day > cut && r.del !== null);
  if (train.length < 60 || test.length < 20) return null;
  const p = fitMilk(train, climate);
  if (!p) return null;
  const byDay = new Map<number, { a: number; e: number }>();
  const cowsUsed = new Set<string>();
  for (const r of test) {
    const a = p.alpha.get(r.lact);
    if (a === undefined) continue;
    cowsUsed.add(r.tag);
    const e = Math.exp(
      lnCurve(p, a, r.del as number, hs(climate.get(r.day)?.thi)) + (p.sigma * p.sigma) / 2,
    );
    const d = byDay.get(r.day) ?? { a: 0, e: 0 };
    d.a += r.liters;
    d.e += e;
    byDay.set(r.day, d);
  }
  const days = [...byDay.values()];
  if (days.length < 5) return null;
  return {
    mape: mape(
      days.map((d) => d.a),
      days.map((d) => d.e),
    ),
    days: days.length,
    cows: cowsUsed.size,
  };
}

/* ═════════════════════════ REPRODUCCIÓN ═════════════════════════ */

export interface ServiceRow {
  tag: string;
  day: number;
  /** 1 preñada, 0 vacía. */
  y: number;
  x: Vec;
}

const FEATURES = [
  "Intercepto",
  "Días posparto",
  "Servicio antes de 45 días",
  "Número de servicio",
  "Inseminación",
  "Primer parto",
  "Calor en los 21 días previos",
] as const;

interface ServiceCtx {
  dpp: number | null;
  nserv: number;
  ai: boolean;
  heifer: boolean;
  heat21: number | null;
}

function featureRow(s: ServiceCtx): Vec {
  const dpp = s.dpp === null ? 80 : Math.min(250, s.dpp);
  return [
    1,
    (dpp - 80) / 40,
    s.dpp !== null && s.dpp < 45 ? 1 : 0,
    Math.min(3, s.nserv - 1),
    s.ai ? 1 : 0,
    s.heifer ? 1 : 0,
    s.heat21 === null ? 0 : Math.max(0, s.heat21 - THI_REPRO) / 3,
  ];
}

function serviceContext(t: Timeline, day: number, climate: ClimateIndex, via: string): ServiceCtx {
  const parto = lastBefore(t.partos, day - 1);
  const since = parto ?? Number.NEGATIVE_INFINITY;
  const nserv = t.services.filter((s) => s.day > since && s.day < day).length + 1;
  const h = climate.meanThi(day - 21, day - 1);
  return {
    dpp: parto === null ? null : day - parto,
    nserv,
    ai: via === "IA" || via === "Transferencia de embrión",
    heifer: parto === null,
    heat21: h && h.coverage >= 0.6 ? h.value : null,
  };
}

/** Servicios con resultado conocido: diagnóstico, parto a término o retorno a celo. */
export function serviceDataset(
  input: PredictInput,
  tl: Map<string, Timeline>,
  climate: ClimateIndex,
): ServiceRow[] {
  const species = new Map(input.animals.map((a) => [a.tag, a.species]));
  const rows: ServiceRow[] = [];
  for (const [tag, t] of tl) {
    const gest = input.rules[species.get(tag) ?? "bovino"].gestacion;
    t.services.forEach((s, i) => {
      const next = t.services[i + 1]?.day ?? Number.POSITIVE_INFINITY;
      let y: number | null = null;
      const dx = t.dx.find(
        (d) => d.day > s.day && d.day < next && (d.result === "Preñada" || d.result === "Vacía"),
      );
      if (dx) y = dx.result === "Preñada" ? 1 : 0;
      else if (t.partos.some((p) => p >= s.day + gest - 25 && p <= s.day + gest + 20)) y = 1;
      else if (next - s.day >= 18 && next - s.day <= 60) y = 0;
      if (y === null) return;
      rows.push({ tag, day: s.day, y, x: featureRow(serviceContext(t, s.day, climate, s.via)) });
    });
  }
  return rows;
}

export interface ReproFactor {
  name: string;
  /** Razón de probabilidades (odds ratio) para el cambio indicado. */
  oddsRatio: number;
  change: string;
  significant: boolean;
}

export interface OpenFemale {
  tag: string;
  category: string;
  dpp: number | null;
  services: number;
  /** Probabilidad de quedar preñada si se sirve hoy (inseminación). */
  pToday: number;
  low: number;
  high: number;
  heatNow: boolean;
}

export interface ReproForecast {
  model: {
    n: number;
    rate: number;
    auc: number | null;
    brierSkill: number | null;
    factors: ReproFactor[];
    heatUsed: boolean;
  } | null;
  /** Tasa de concepción observada (sin modelo) y su número de servicios. */
  observed: { rate: number; n: number };
  open: OpenFemale[];
}

const RIDGE = [0, 1, 1, 1, 1, 1, 1];

export function forecastRepro(input: PredictInput): ReproForecast {
  const today = dayNum(input.today);
  const tl = timelines(input.events);
  const climate = new ClimateIndex(input.climate, today);
  const data = serviceDataset(input, tl, climate);
  const n = data.length;
  const pos = data.filter((r) => r.y === 1).length;
  const rate = n ? pos / n : 0.45;
  const observed = { rate: n ? pos / n : Number.NaN, n };
  const heatUsed = data.filter((r) => (r.x[6] as number) > 0).length >= 5;

  let model: ReproForecast["model"] = null;
  let predictor: ((x: Vec) => number) | null = null;
  let cov: number[] | null = null;
  if (n >= 40 && pos >= 8 && n - pos >= 8) {
    const prior = [Math.log(rate / (1 - rate)), 0, 0, 0, 0, 0, 0];
    const fit = logistic(
      data.map((r) => r.x),
      data.map((r) => r.y),
      { ridge: RIDGE, prior },
    );
    if (fit) {
      predictor = fit.predict;
      cov = fit.se;
      // Validación cruzada en 5 partes: cada servicio se predice con un modelo que no lo vio.
      const scores: number[] = [];
      const ys: number[] = [];
      for (let k = 0; k < 5; k++) {
        const train = data.filter((_, i) => i % 5 !== k);
        const test = data.filter((_, i) => i % 5 === k);
        const f = logistic(
          train.map((r) => r.x),
          train.map((r) => r.y),
          { ridge: RIDGE, prior },
        );
        if (!f) continue;
        for (const r of test) {
          scores.push(f.predict(r.x));
          ys.push(r.y);
        }
      }
      const base = brier(
        ys.map(() => rate),
        ys,
      );
      const a = auc(scores, ys);
      const changes = [
        "",
        "+30 días posparto",
        "servir antes de 45 días",
        "cada servicio repetido",
        "inseminación frente a monta",
        "primer parto",
        "+3 puntos de ITH sobre 73",
      ];
      const scale = [0, 0.75, 1, 1, 1, 1, 1];
      model = {
        n,
        rate,
        auc: Number.isFinite(a) ? a : null,
        brierSkill: base > 0 ? 1 - brier(scores, ys) / base : null,
        heatUsed,
        factors: FEATURES.slice(1)
          .map((name, i) => {
            const j = i + 1;
            const b = (fit.coef[j] as number) * (scale[j] as number);
            const se = (fit.se[j] as number) * (scale[j] as number);
            return {
              name,
              oddsRatio: Math.exp(b),
              change: changes[j] as string,
              significant: Math.abs(b) > 1.96 * se,
            };
          })
          // Solo los factores que varían en los datos de la finca: lo demás no se puede estimar.
          .filter((_, i) => variance(data.map((r) => r.x[i + 1] as number)) > 0)
          .filter((f) => f.name !== "Calor en los 21 días previos" || heatUsed),
      };
    }
  }

  // Hembras abiertas: vacas sin preñez confirmada desde su último parto o servicio, y novillas.
  const open: OpenFemale[] = [];
  const heatNowCtx = climate.meanThi(today - 21, today - 1);
  for (const a of input.animals) {
    if (a.sex !== "hembra" || !["Vaca", "Novilla"].includes(a.category)) continue;
    const t = tl.get(a.tag) ?? {
      partos: [],
      secados: [],
      services: [],
      dx: [],
      celos: [],
      abortos: [],
    };
    const rules = input.rules[a.species];
    const lastService = t.services.at(-1)?.day ?? null;
    const lastParto = t.partos.at(-1) ?? null;
    const lastPreg = [...t.dx].reverse().find((d) => d.result === "Preñada")?.day ?? null;
    const lastEmpty = [...t.dx].reverse().find((d) => d.result === "Vacía")?.day ?? null;
    const pregnant =
      lastPreg !== null &&
      (lastParto === null || lastPreg > lastParto) &&
      (lastEmpty === null || lastPreg > lastEmpty) &&
      !t.abortos.some((x) => x > lastPreg);
    // Servida hace poco y sin diagnóstico: aún no se sabe; no se cuenta como abierta.
    const waiting =
      lastService !== null &&
      (lastParto === null || lastService > lastParto) &&
      today - lastService < 45 &&
      (lastEmpty === null || lastEmpty < lastService);
    if (pregnant || waiting) continue;
    const dpp = lastParto === null ? null : today - lastParto;
    if (dpp !== null && dpp < rules.esperaVoluntaria) continue;
    if (a.category === "Novilla" && lastParto === null && a.ageDays !== null && a.ageDays < 365)
      continue;
    const ctx = serviceContext(t, today, climate, "IA");
    const x = featureRow({
      ...ctx,
      heat21: heatNowCtx && heatNowCtx.coverage >= 0.6 ? heatNowCtx.value : null,
    });
    let p = rate;
    let low = rate;
    let high = rate;
    if (predictor) {
      p = predictor(x);
      // Intervalo aproximado con los errores estándar (sin covarianzas): orientativo.
      const se = Math.sqrt(sum(x.map((v, j) => (v * (cov?.[j] ?? 0)) ** 2)));
      const lg = Math.log(p / (1 - p));
      low = 1 / (1 + Math.exp(-(lg - 1.2816 * se)));
      high = 1 / (1 + Math.exp(-(lg + 1.2816 * se)));
    } else if (n > 0) {
      // Sin modelo: tasa observada con intervalo de Wilson.
      const zq = 1.2816;
      const den = 1 + (zq * zq) / n;
      const c = (rate + (zq * zq) / (2 * n)) / den;
      const h = (zq * Math.sqrt((rate * (1 - rate)) / n + (zq * zq) / (4 * n * n))) / den;
      low = Math.max(0, c - h);
      high = Math.min(1, c + h);
    }
    open.push({
      tag: a.tag,
      category: a.category,
      dpp,
      services: ctx.nserv - 1,
      pToday: p,
      low,
      high,
      heatNow: Boolean(heatNowCtx && heatNowCtx.value >= THI_REPRO),
    });
  }
  open.sort((a, b) => b.pToday - a.pToday);
  return { model, observed, open };
}

/* ═════════════════════════ CRECIMIENTO ═════════════════════════ */

export interface GrowthAnimal {
  tag: string;
  category: string;
  lastKg: number;
  lastDate: string;
  /** Ganancia diaria estimada (kg/día) y su error estándar. */
  gdp: number;
  gdpSe: number;
  /** Solo con el grupo (una sola pesada o pocas): se usa la ganancia del grupo. */
  fromGroup: boolean;
  weighings: number;
  in30: number;
  in60: number;
  in90: number;
}

export interface GrowthForecast {
  animals: GrowthAnimal[];
  groups: { key: string; gdp: number; n: number }[];
  /** Cambio en la ganancia diaria (kg/día) por cada mm diario de lluvia, si se pudo estimar. */
  rainEffect: { perMm: number; se: number; intervals: number } | null;
  /** Ganancia esperada en los próximos 16 días con el pronóstico de lluvia, frente a la normal. */
  rainAdjust: number;
}

export function forecastGrowth(input: PredictInput): GrowthForecast {
  const today = dayNum(input.today);
  const climate = new ClimateIndex(input.climate, today);
  const byTag = new Map<string, { day: number; kg: number }[]>();
  for (const e of input.events) {
    if (e.type !== "peso") continue;
    const kg = Number(e.data.kg);
    if (!(kg > 0)) continue;
    const list = byTag.get(e.tag) ?? [];
    list.push({ day: dayNum(e.date), kg });
    byTag.set(e.tag, list);
  }
  const animals = new Map(input.animals.map((a) => [a.tag, a]));
  const groupOf = (a: PAnimal | undefined) =>
    a ? `${a.species === "bufalino" ? "Búfalos" : "Bovinos"} · ${a.category}` : "Otros";

  interface Est {
    tag: string;
    g: number;
    v: number;
    n: number;
    last: { day: number; kg: number };
    group: string;
  }
  const ests: Est[] = [];
  const singles: { tag: string; last: { day: number; kg: number }; group: string; n: number }[] =
    [];
  const residVars: number[] = [];
  const intervals: { tag: string; gdp: number; rain: number }[] = [];
  for (const [tag, raw] of byTag) {
    const a = animals.get(tag);
    if (!a) continue;
    const pts = raw.filter((p) => p.day > today - 365).sort((x, y) => x.day - y.day);
    if (pts.length === 0) continue;
    const last = pts.at(-1) as { day: number; kg: number };
    const group = groupOf(a);
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1] as { day: number; kg: number };
      const p1 = pts[i] as { day: number; kg: number };
      const span = p1.day - p0.day;
      const r = climate.meanRain(p0.day, p1.day - 1);
      if (span >= 21 && r && r.coverage >= 0.7)
        intervals.push({ tag, gdp: (p1.kg - p0.kg) / span, rain: r.value });
    }
    const spanAll = last.day - (pts[0] as { day: number }).day;
    if (pts.length < 2 || spanAll < 21) {
      singles.push({ tag, last, group, n: pts.length });
      continue;
    }
    const f = ols(
      pts.map((p) => [1, p.day - last.day]),
      pts.map((p) => p.kg),
    );
    if (!f) continue;
    const sxx = sum(pts.map((p) => (p.day - mean(pts.map((q) => q.day))) ** 2));
    if (pts.length >= 3) residVars.push(f.sigma * f.sigma);
    ests.push({ tag, g: f.coef[1] as number, v: sxx, n: pts.length, last, group });
  }
  // Varianza del error de la báscula, común a todos (de los animales con 3 o más pesadas).
  const s2 = residVars.length ? mean(residVars) : 25;
  for (const e of ests) e.v = s2 / Math.max(1, e.v);

  const groups = new Map<string, Est[]>();
  for (const e of ests) groups.set(e.group, [...(groups.get(e.group) ?? []), e]);
  const groupStats = new Map<string, { gdp: number; tau2: number; n: number; meanVar: number }>();
  for (const [key, list] of groups) {
    const tau2 =
      list.length >= 3
        ? Math.max(0, variance(list.map((e) => e.g)) - mean(list.map((e) => e.v)))
        : 0.01;
    const w = list.map((e) => 1 / (e.v + tau2 + 1e-6));
    const gbar = sum(list.map((e, i) => e.g * (w[i] as number))) / sum(w);
    groupStats.set(key, { gdp: gbar, tau2, n: list.length, meanVar: 1 / sum(w) });
  }

  // Efecto de la lluvia en la ganancia (efecto fijo por animal), si hay intervalos suficientes.
  let rainEffect: GrowthForecast["rainEffect"] = null;
  if (intervals.length >= 15) {
    const byA = new Map<string, typeof intervals>();
    for (const it of intervals) byA.set(it.tag, [...(byA.get(it.tag) ?? []), it]);
    const xs: Mat = [];
    const ys: Vec = [];
    for (const list of byA.values()) {
      if (list.length < 2) continue;
      const mr = mean(list.map((i) => i.rain));
      const mg = mean(list.map((i) => i.gdp));
      for (const i of list) {
        xs.push([i.rain - mr]);
        ys.push(i.gdp - mg);
      }
    }
    const f = xs.length >= 10 ? ols(xs, ys) : null;
    if (f && Number.isFinite(f.coef[0]))
      rainEffect = { perMm: f.coef[0] as number, se: f.se[0] as number, intervals: xs.length };
  }
  let rainAdjust = 0;
  if (
    rainEffect &&
    Math.abs(rainEffect.perMm) > 1.96 * rainEffect.se &&
    climate.recentRain !== null
  ) {
    const next = input.climate.filter((c) => c.forecast && dayNum(c.date) > today);
    if (next.length >= 7)
      rainAdjust = rainEffect.perMm * (mean(next.map((c) => c.rain)) - climate.recentRain);
  }

  const out: GrowthAnimal[] = [];
  const project = (
    tag: string,
    last: { day: number; kg: number },
    g: number,
    se: number,
    fromGroup: boolean,
    n: number,
  ) => {
    const a = animals.get(tag);
    const at = (h: number) => {
      const days = today + h - last.day;
      const adj = Math.min(16, Math.max(0, h)) * rainAdjust;
      return Math.max(0, last.kg + g * days + adj);
    };
    out.push({
      tag,
      category: a?.category ?? "",
      lastKg: last.kg,
      lastDate: dayStr(last.day),
      gdp: g,
      gdpSe: se,
      fromGroup,
      weighings: n,
      in30: at(30),
      in60: at(60),
      in90: at(90),
    });
  };
  for (const e of ests) {
    const gs = groupStats.get(e.group);
    const tau2 = gs?.tau2 ?? 0.01;
    // Bayes empírico: más pesadas y más separadas → manda el animal; pocas → manda el grupo.
    const k = tau2 / (tau2 + e.v);
    const g = k * e.g + (1 - k) * (gs?.gdp ?? e.g);
    const se = Math.sqrt(1 / (1 / Math.max(tau2, 1e-6) + 1 / Math.max(e.v, 1e-6)));
    project(e.tag, e.last, g, se, false, e.n);
  }
  for (const s of singles) {
    const gs = groupStats.get(s.group);
    if (!gs) continue;
    // Sin pesajes propios hereda la ganancia del grupo con toda su incertidumbre: la diferencia
    // entre animales más el error del promedio del grupo.
    project(s.tag, s.last, gs.gdp, Math.sqrt(gs.tau2 + gs.meanVar), true, s.n);
  }
  return {
    // Primero los que tienen pesajes propios; luego los estimados con su grupo.
    animals: out.sort((a, b) => Number(a.fromGroup) - Number(b.fromGroup) || b.gdp - a.gdp),
    groups: [...groupStats.entries()].map(([key, s]) => ({ key, gdp: s.gdp, n: s.n })),
    rainEffect,
    rainAdjust,
  };
}

/** Días que faltan para llegar a un peso meta con la ganancia estimada; null si no se alcanza. */
export function daysToTarget(a: GrowthAnimal, target: number, today: string): number | null {
  if (a.gdp <= 0.01) return null;
  const now = a.lastKg + a.gdp * (dayNum(today) - dayNum(a.lastDate));
  if (now >= target) return 0;
  return Math.ceil((target - now) / a.gdp);
}

/* ═════════════════════════ CLIMA ═════════════════════════ */

export interface ClimateOutlook {
  days: ClimateDay[];
  milkHeatDays: number;
  reproHeatDays: number;
  rainNext16: number;
  historyDays: number;
}

export function climateOutlook(input: PredictInput): ClimateOutlook {
  const today = dayNum(input.today);
  const next = input.climate
    .filter((c) => dayNum(c.date) >= today && c.forecast)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(0, 16);
  return {
    days: next,
    milkHeatDays: next.filter((d) => d.thi >= THI_MILK).length,
    reproHeatDays: next.filter((d) => d.thi >= THI_REPRO).length,
    rainNext16: sum(next.map((d) => d.rain)),
    historyDays: input.climate.filter((c) => !c.forecast).length,
  };
}

/** Todo junto, para la pantalla. */
export function analyze(input: PredictInput) {
  return {
    milk: forecastMilk(input),
    repro: forecastRepro(input),
    growth: forecastGrowth(input),
    climate: climateOutlook(input),
  };
}
export type Analysis = ReturnType<typeof analyze>;
