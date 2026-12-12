/**
 * Herramientas numéricas para los modelos de predicción: mínimos cuadrados con penalización
 * (ridge) hacia un valor de referencia, regresión logística por IRLS, métricas de validación y
 * cuantiles. Matrices pequeñas (pocas variables), resueltas en el dispositivo y sin conexión.
 */

export type Vec = number[];
export type Mat = number[][];

export const sum = (xs: Vec) => xs.reduce((s, v) => s + v, 0);
export const mean = (xs: Vec) => (xs.length ? sum(xs) / xs.length : Number.NaN);
export function variance(xs: Vec): number {
  if (xs.length < 2) return Number.NaN;
  const m = mean(xs);
  return sum(xs.map((v) => (v - m) ** 2)) / (xs.length - 1);
}

/** Inversa por Gauss-Jordan con pivoteo parcial; null si la matriz es singular. */
export function invert(a: Mat): Mat | null {
  const n = a.length;
  const m = a.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]?.[c] ?? 0) > Math.abs(m[p]?.[c] ?? 0)) p = r;
    const pivot = m[p]?.[c] ?? 0;
    if (Math.abs(pivot) < 1e-12) return null;
    [m[c], m[p]] = [m[p] as Vec, m[c] as Vec];
    const row = m[c] as Vec;
    for (let j = 0; j < 2 * n; j++) row[j] = (row[j] as number) / pivot;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]?.[c] ?? 0;
      if (f === 0) continue;
      const rr = m[r] as Vec;
      for (let j = 0; j < 2 * n; j++) rr[j] = (rr[j] as number) - f * (row[j] as number);
    }
  }
  return m.map((row) => row.slice(n));
}

const mulMV = (a: Mat, v: Vec): Vec => a.map((row) => sum(row.map((x, j) => x * (v[j] ?? 0))));

export interface LinearFit {
  coef: Vec;
  /** Error estándar de cada coeficiente. */
  se: Vec;
  /** Desviación estándar de los residuos. */
  sigma: number;
  residuals: Vec;
  r2: number;
  n: number;
}

/**
 * Mínimos cuadrados (con pesos opcionales) penalizados hacia `prior`:
 * minimiza Σ w (y − Xβ)² + Σ λⱼ (βⱼ − pⱼ)². Con λ = 0 es la regresión ordinaria.
 */
export function ols(
  x: Mat,
  y: Vec,
  opts: { ridge?: Vec; prior?: Vec; weights?: Vec } = {},
): LinearFit | null {
  const n = y.length;
  const k = x[0]?.length ?? 0;
  if (n === 0 || k === 0) return null;
  const w = opts.weights ?? y.map(() => 1);
  const lam = opts.ridge ?? Array.from({ length: k }, () => 0);
  const pri = opts.prior ?? Array.from({ length: k }, () => 0);
  const xtx: Mat = Array.from({ length: k }, () => Array.from({ length: k }, () => 0));
  const xty: Vec = Array.from({ length: k }, () => 0);
  for (let i = 0; i < n; i++) {
    const row = x[i] as Vec;
    const wi = w[i] ?? 1;
    for (let a = 0; a < k; a++) {
      xty[a] = (xty[a] as number) + wi * (row[a] as number) * (y[i] as number);
      for (let b = 0; b < k; b++)
        (xtx[a] as Vec)[b] =
          ((xtx[a] as Vec)[b] as number) + wi * (row[a] as number) * (row[b] as number);
    }
  }
  for (let a = 0; a < k; a++) {
    (xtx[a] as Vec)[a] = ((xtx[a] as Vec)[a] as number) + (lam[a] ?? 0);
    xty[a] = (xty[a] as number) + (lam[a] ?? 0) * (pri[a] ?? 0);
  }
  const inv = invert(xtx);
  if (!inv) return null;
  const coef = mulMV(inv, xty);
  const residuals = y.map((yi, i) => yi - sum((x[i] as Vec).map((v, j) => v * (coef[j] ?? 0))));
  const sse = sum(residuals.map((r, i) => (w[i] ?? 1) * r * r));
  const dof = Math.max(1, n - k);
  const sigma = Math.sqrt(sse / dof);
  const ym = mean(y);
  const sst = sum(y.map((v) => (v - ym) ** 2));
  return {
    coef,
    se: inv.map((row, i) => Math.sqrt(Math.max(0, (row[i] ?? 0) * sigma * sigma))),
    sigma,
    residuals,
    r2: sst > 0 ? 1 - sse / sst : 0,
    n,
  };
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-35, Math.min(35, z))));

export interface LogisticFit {
  coef: Vec;
  se: Vec;
  converged: boolean;
  predict(row: Vec): number;
}

/**
 * Regresión logística por mínimos cuadrados reponderados (IRLS), con penalización ridge hacia
 * `prior` para que pocos datos no den coeficientes desbocados. La primera columna es el intercepto.
 */
export function logistic(
  x: Mat,
  y: Vec,
  opts: { ridge?: Vec; prior?: Vec; iterations?: number } = {},
): LogisticFit | null {
  const k = x[0]?.length ?? 0;
  if (y.length === 0 || k === 0) return null;
  const lam = opts.ridge ?? Array.from({ length: k }, () => 0);
  const pri = opts.prior ?? Array.from({ length: k }, () => 0);
  let beta: Vec = [...pri];
  let converged = false;
  let cov: Mat | null = null;
  for (let it = 0; it < (opts.iterations ?? 50); it++) {
    const h: Mat = Array.from({ length: k }, () => Array.from({ length: k }, () => 0));
    const g: Vec = Array.from({ length: k }, () => 0);
    for (let i = 0; i < y.length; i++) {
      const row = x[i] as Vec;
      const p = sigmoid(sum(row.map((v, j) => v * (beta[j] as number))));
      const wi = Math.max(p * (1 - p), 1e-9);
      for (let a = 0; a < k; a++) {
        g[a] = (g[a] as number) + (row[a] as number) * ((y[i] as number) - p);
        for (let b = 0; b < k; b++)
          (h[a] as Vec)[b] =
            ((h[a] as Vec)[b] as number) + wi * (row[a] as number) * (row[b] as number);
      }
    }
    for (let a = 0; a < k; a++) {
      g[a] = (g[a] as number) - (lam[a] ?? 0) * ((beta[a] as number) - (pri[a] ?? 0));
      (h[a] as Vec)[a] = ((h[a] as Vec)[a] as number) + (lam[a] ?? 0);
    }
    cov = invert(h);
    if (!cov) return null;
    const step = mulMV(cov, g);
    beta = beta.map((b, j) => b + (step[j] as number));
    if (Math.max(...step.map(Math.abs)) < 1e-7) {
      converged = true;
      break;
    }
  }
  const final = beta;
  return {
    coef: final,
    se: (cov ?? []).map((row, i) => Math.sqrt(Math.max(0, row[i] ?? 0))),
    converged,
    predict: (row) => sigmoid(sum(row.map((v, j) => v * (final[j] ?? 0)))),
  };
}

/** Área bajo la curva ROC: probabilidad de ordenar bien un caso positivo frente a uno negativo. */
export function auc(scores: Vec, labels: Vec): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  if (pos.length === 0 || neg.length === 0) return Number.NaN;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

/** Puntaje de Brier: error cuadrático medio de las probabilidades (0 es perfecto). */
export const brier = (p: Vec, y: Vec) => mean(p.map((v, i) => (v - (y[i] as number)) ** 2));

/** Cuantil de la normal estándar (aproximación de Acklam, error < 1,2·10⁻⁹). */
export function normalQuantile(p: number): number {
  if (p <= 0) return Number.NEGATIVE_INFINITY;
  if (p >= 1) return Number.POSITIVE_INFINITY;
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716,
    2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972,
    -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  const poly = (cs: number[], x: number) => cs.reduce((acc, ci) => acc * x + ci, 0);
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return poly(c, q) / (poly(d, q) * q + 1);
  }
  if (p > 1 - lo) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -poly(c, q) / (poly(d, q) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (poly(a, r) * q) / poly([...b, 1], r);
}

/** Error porcentual absoluto medio, ignorando reales en cero. */
export function mape(actual: Vec, predicted: Vec): number {
  const e = actual.flatMap((a, i) => (a > 0 ? [Math.abs(a - (predicted[i] as number)) / a] : []));
  return e.length ? mean(e) * 100 : Number.NaN;
}

/** Autocorrelación de orden 1 de una serie de residuos. */
export function lag1(xs: Vec): number {
  if (xs.length < 3) return 0;
  const m = mean(xs);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    den += ((xs[i] as number) - m) ** 2;
    if (i > 0) num += ((xs[i] as number) - m) * ((xs[i - 1] as number) - m);
  }
  return den > 0 ? Math.max(-0.99, Math.min(0.99, num / den)) : 0;
}
