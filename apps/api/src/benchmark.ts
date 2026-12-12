import type {
  BenchmarkDto,
  BenchmarkKey,
  BenchmarkMetricDto,
  BenchmarkPeersDto,
  Species,
} from "@ganaderia/contracts";
import type { Db, Q } from "./db.js";
import { todayIn } from "./sync.js";

/**
 * Comparación con fincas de la región: indicadores de la ganadería frente a la mediana de las
 * fincas de su departamento que autorizaron el uso agregado y anónimo de sus datos.
 * - Nunca se muestra un grupo de menos de MIN_PEERS fincas (anonimato); si el departamento no
 *   alcanza, se compara con el país.
 * - Reciprocidad: solo ve el grupo quien también aporta sus datos.
 * - Cada indicador exige un mínimo de registros por finca para no comparar ruido.
 * - Las cuentas de muestra solo se comparan entre ellas.
 */

export const MIN_PEERS = 5;
const MIN_PEERS_SAMPLE = 2;
const CACHE_MS = 6 * 3600_000;

const DEF: Record<BenchmarkKey, Omit<BenchmarkMetricDto, "mine" | "peers">> = {
  prenez: {
    key: "prenez",
    label: "Preñez al diagnóstico",
    unit: "%",
    better: "alto",
    formula:
      "Diagnósticos «Preñada» sobre diagnósticos con resultado, últimos 12 meses (mínimo 10).",
  },
  leche: {
    key: "leche",
    label: "Leche por hembra en ordeño",
    unit: "L/día",
    better: "alto",
    formula: "Litros registrados sobre días-animal ordeñados, últimos 30 días (mínimo 30).",
  },
  gdp: {
    key: "gdp",
    label: "Ganancia diaria de peso",
    unit: "g/día",
    better: "alto",
    formula:
      "Primer y último pesaje de cada animal en 12 meses, separados 30 días o más (mínimo 3 animales).",
  },
  iep: {
    key: "iep",
    label: "Intervalo entre partos",
    unit: "días",
    better: "bajo",
    formula: "Días entre partos seguidos de la misma hembra, últimos 3 años (mínimo 3 intervalos).",
  },
};
const KEYS = Object.keys(DEF) as BenchmarkKey[];

type OrgValues = Map<string, Partial<Record<BenchmarkKey, number>>>;

/** Percentil con interpolación lineal (los valores ya ordenados). */
export function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  const a = sorted[lo] as number;
  const b = sorted[hi] as number;
  return a + (b - a) * (i - lo);
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** Indicadores por ganadería para una especie, calculados en SQL sobre los eventos. */
async function metrics(
  q: Q,
  orgIds: string[],
  species: Species,
  today: string,
): Promise<OrgValues> {
  const out: OrgValues = new Map();
  const put = (org: string, k: BenchmarkKey, v: number) => {
    const m = out.get(org) ?? {};
    m[k] = v;
    out.set(org, m);
  };
  if (orgIds.length === 0) return out;
  const args = [orgIds, species, today];

  const prenez = await q<{ org: string; p: string | number; n: string | number }>(
    `SELECT e.organization_id AS org,
            count(*) FILTER (WHERE e.payload->>'result' = 'Preñada') AS p,
            count(*) AS n
       FROM animal_event e JOIN animal a ON a.id = e.animal_id
      WHERE e.organization_id = ANY($1::uuid[]) AND a.species = $2 AND e.type = 'dx'
        AND e.payload->>'result' IN ('Preñada', 'Vacía')
        AND e.occurred_on > $3::date - 365 AND e.occurred_on <= $3::date
      GROUP BY 1`,
    args,
  );
  for (const r of prenez)
    if (Number(r.n) >= 10) put(r.org, "prenez", (Number(r.p) / Number(r.n)) * 100);

  const leche = await q<{ org: string; l: string | number; d: string | number }>(
    `SELECT e.organization_id AS org, sum((e.payload->>'liters')::numeric) AS l,
            count(DISTINCT (e.animal_id, e.occurred_on)) AS d
       FROM animal_event e JOIN animal a ON a.id = e.animal_id
      WHERE e.organization_id = ANY($1::uuid[]) AND a.species = $2 AND e.type = 'leche'
        AND e.occurred_on > $3::date - 30 AND e.occurred_on <= $3::date
      GROUP BY 1`,
    args,
  );
  for (const r of leche) if (Number(r.d) >= 30) put(r.org, "leche", Number(r.l) / Number(r.d));

  const gdp = await q<{ org: string; g: string | number; n: string | number }>(
    `WITH w AS (
       SELECT e.organization_id AS org, e.animal_id,
              first_value((e.payload->>'kg')::numeric) OVER s AS kg0,
              first_value(e.occurred_on) OVER s AS d0,
              last_value((e.payload->>'kg')::numeric) OVER s AS kg1,
              last_value(e.occurred_on) OVER s AS d1
         FROM animal_event e JOIN animal a ON a.id = e.animal_id
        WHERE e.organization_id = ANY($1::uuid[]) AND a.species = $2 AND e.type = 'peso'
          AND e.occurred_on > $3::date - 365 AND e.occurred_on <= $3::date
       WINDOW s AS (PARTITION BY e.animal_id ORDER BY e.occurred_on, e.recorded_at
                    ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
     ), per AS (
       SELECT DISTINCT org, animal_id, (kg1 - kg0) * 1000 / (d1 - d0) AS g
         FROM w WHERE d1 - d0 >= 30
     )
     SELECT org, avg(g) AS g, count(*) AS n FROM per GROUP BY org`,
    args,
  );
  for (const r of gdp) if (Number(r.n) >= 3) put(r.org, "gdp", Number(r.g));

  const iep = await q<{ org: string; d: string | number; n: string | number }>(
    `WITH p AS (
       SELECT e.organization_id AS org, e.occurred_on,
              e.occurred_on - lag(e.occurred_on) OVER (PARTITION BY e.animal_id ORDER BY e.occurred_on) AS gap
         FROM animal_event e JOIN animal a ON a.id = e.animal_id
        WHERE e.organization_id = ANY($1::uuid[]) AND a.species = $2 AND e.type = 'parto'
          AND e.occurred_on <= $3::date
     )
     SELECT org, avg(gap) AS d, count(*) AS n FROM p
      WHERE gap BETWEEN 280 AND 1000 AND occurred_on > $3::date - 1095
      GROUP BY org`,
    args,
  );
  for (const r of iep) if (Number(r.n) >= 3) put(r.org, "iep", Number(r.d));
  return out;
}

interface PoolOrg {
  id: string;
  department: string | null;
}

/**
 * Ganaderías que aportan al análisis: alguna persona con papel de propietario o administrador
 * autorizó el uso agregado en su consentimiento vigente. Las de muestra, solo entre ellas.
 */
async function pool(q: Q, sample: boolean): Promise<PoolOrg[]> {
  return q<PoolOrg>(
    `SELECT o.id, nullif(trim(o.department), '') AS department FROM organization o
      WHERE coalesce(o.herd_estimate->>'demo' = 'true', false) = $1
        AND ($1 OR EXISTS (
          SELECT 1 FROM membership m
            JOIN LATERAL (SELECT c.sector_analysis FROM data_consent c WHERE c.user_id = m.user_id
                           ORDER BY c.accepted_at DESC, c.id DESC LIMIT 1) last ON true
           WHERE m.organization_id = o.id AND m.role IN ('propietario', 'admin_entidad')
             AND last.sector_analysis))`,
    [sample],
  );
}

const norm = (s: string | null) =>
  (s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

function peersOf(
  values: number[],
  scope: BenchmarkPeersDto["scope"],
  label: string,
  min: number,
): BenchmarkPeersDto | null {
  if (values.length < min) return null;
  const s = [...values].sort((a, b) => a - b);
  return {
    scope,
    label,
    n: s.length,
    p25: round(quantile(s, 0.25)),
    median: round(quantile(s, 0.5)),
    p75: round(quantile(s, 0.75)),
  };
}

const cache = new Map<string, { at: number; pool: PoolOrg[]; values: OrgValues }>();

export async function benchmark(
  db: Db,
  orgId: string,
  species: Species,
  now = Date.now(),
): Promise<BenchmarkDto> {
  const today = todayIn(undefined, new Date(now));
  return db.admin(async (q) => {
    const [me] = await q<{ department: string | null; demo: boolean }>(
      `SELECT nullif(trim(department), '') AS department,
              coalesce(herd_estimate->>'demo' = 'true', false) AS demo
         FROM organization WHERE id = $1`,
      [orgId],
    );
    const sample = Boolean(me?.demo);
    const key = `${sample}|${species}|${today}`;
    let hit = cache.get(key);
    if (!hit || now - hit.at > CACHE_MS) {
      const orgs = await pool(q, sample);
      hit = {
        at: now,
        pool: orgs,
        values: await metrics(
          q,
          orgs.map((o) => o.id),
          species,
          today,
        ),
      };
      cache.set(key, hit);
      if (cache.size > 50) cache.delete(cache.keys().next().value as string);
    }
    const contributes = hit.pool.some((o) => o.id === orgId);
    const mine = (await metrics(q, [orgId], species, today)).get(orgId) ?? {};
    const region = me?.department ?? null;
    const min = sample ? MIN_PEERS_SAMPLE : MIN_PEERS;
    const others = hit.pool.filter((o) => o.id !== orgId);
    const inRegion = region ? others.filter((o) => norm(o.department) === norm(region)) : [];

    const result: BenchmarkMetricDto[] = KEYS.map((k) => {
      const vals = (orgs: PoolOrg[]) =>
        orgs.flatMap((o) => {
          const v = hit?.values.get(o.id)?.[k];
          return v === undefined ? [] : [v];
        });
      const peers =
        sample || contributes
          ? (peersOf(vals(inRegion), "region", region ?? "", min) ??
            peersOf(vals(others), "pais", "Colombia", min))
          : null;
      const v = mine[k];
      return { ...DEF[k], mine: v === undefined ? null : round(v), peers };
    });
    return {
      species,
      region,
      contributes: sample || contributes,
      sample,
      metrics: result,
      generatedAt: new Date(now).toISOString(),
    };
  });
}

/** Solo para pruebas: olvida los grupos calculados. */
export const clearBenchmarkCache = () => cache.clear();
