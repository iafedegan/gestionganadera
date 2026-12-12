import type { BenchmarkPeersDto } from "@ganaderia/contracts";

export interface Standing {
  tone: "verde" | "ambar" | "rojo" | "gris";
  text: string;
}

/**
 * Dónde queda la finca frente a su grupo, en palabras: el cuartil superior, el rango típico
 * (entre el percentil 25 y el 75) o el cuartil inferior, según qué sea mejor en ese indicador.
 */
export function standing(
  mine: number | null,
  peers: BenchmarkPeersDto | null,
  better: "alto" | "bajo",
): Standing {
  if (mine === null) return { tone: "gris", text: "Sin datos suficientes en su finca." };
  if (!peers) return { tone: "gris", text: "Aún no hay suficientes fincas para comparar." };
  const top = better === "alto" ? mine > peers.p75 : mine < peers.p25;
  const low = better === "alto" ? mine < peers.p25 : mine > peers.p75;
  if (top) return { tone: "verde", text: "Mejor que 3 de cada 4 fincas del grupo." };
  if (low) return { tone: "rojo", text: "Por debajo de 3 de cada 4 fincas del grupo." };
  const vsMedian = better === "alto" ? mine >= peers.median : mine <= peers.median;
  return {
    tone: "ambar",
    text: vsMedian
      ? "En el rango típico, por encima de la mitad de las fincas."
      : "En el rango típico, por debajo de la mitad de las fincas.",
  };
}

/** Posición en porcentaje (0–100) de un valor en una escala que incluye al grupo y a la finca. */
export function scale(values: number[]): (v: number) => number {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo) * 0.15 || Math.abs(hi) * 0.15 || 1;
  const a = lo - pad;
  const b = hi + pad;
  return (v) => ((v - a) / (b - a)) * 100;
}
