import type { BenchmarkDto } from "@ganaderia/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { clearBenchmarkCache, quantile } from "../src/benchmark.js";
import { type Db, createPgliteDb } from "../src/db.js";
import { todayIn } from "../src/sync.js";

const PASSWORD = "clave-de-prueba-123";
const H = { "x-requested-with": "ganaderia" };
let db: Db;
let app: FastifyInstance;
const today = todayIn();
const daysAgo = (n: number) =>
  new Date(Date.parse(`${today}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);

interface Seed {
  name: string;
  department: string;
  consent: boolean | null;
  /** Preñadas de 10 diagnósticos. */
  prenadas?: number;
  /** Litros por vaca y día durante 30 días (una vaca). */
  litros?: number;
  partos?: boolean;
  pesos?: boolean;
}

async function seedOrg(s: Seed): Promise<{ org: string; email: string }> {
  const email = `${s.name.toLowerCase().replace(/\s+/g, "-")}@bench.local`;
  const hash = await hashPassword(PASSWORD);
  const org = await db.admin(async (q) => {
    const [o] = await q<{ id: string }>(
      "INSERT INTO organization (name, department) VALUES ($1,$2) RETURNING id",
      [s.name, s.department],
    );
    const [u] = await q<{ id: string }>(
      "INSERT INTO app_user (email, display_name, password_hash) VALUES ($1,$1,$2) RETURNING id",
      [email, hash],
    );
    await q(
      "INSERT INTO membership (user_id, organization_id, role) VALUES ($1,$2,'propietario')",
      [u?.id, o?.id],
    );
    if (s.consent !== null)
      await q(
        "INSERT INTO data_consent (user_id, version, sector_analysis, share_technical) VALUES ($1,'1',$2,false)",
        [u?.id, s.consent],
      );
    const [f] = await q<{ id: string }>(
      "INSERT INTO farm (organization_id, code, name, species_present) VALUES ($1,'F','F',ARRAY['bovino']) RETURNING id",
      [o?.id],
    );
    const animal = async (tag: string) =>
      (
        await q<{ id: string }>(
          "INSERT INTO animal (id, organization_id, farm_id, tag, species, sex, category, created_by) VALUES (gen_random_uuid(),$1,$2,$3,'bovino','hembra','vaca',$4) RETURNING id",
          [o?.id, f?.id, tag, u?.id],
        )
      )[0]?.id as string;
    const ev = (a: string, type: string, on: string, payload: object) =>
      q(
        "INSERT INTO animal_event (organization_id, farm_id, animal_id, type, occurred_on, tz, user_id, source, payload) VALUES ($1,$2,$3,$4,$5,'America/Bogota',$6,'prueba',$7)",
        [o?.id, f?.id, a, type, on, u?.id, JSON.stringify(payload)],
      );
    if (s.prenadas !== undefined) {
      const a = await animal("DX");
      for (let i = 0; i < 10; i++)
        await ev(a, "dx", daysAgo(10 + i), { result: i < s.prenadas ? "Preñada" : "Vacía" });
    }
    if (s.litros !== undefined) {
      const a = await animal("LECHE");
      for (let i = 0; i < 30; i++)
        await ev(a, "leche", daysAgo(i), { liters: s.litros, shift: "Mañana" });
    }
    if (s.partos)
      for (const t of ["P1", "P2", "P3"]) {
        const a = await animal(t);
        await ev(a, "parto", daysAgo(500), {});
        await ev(a, "parto", daysAgo(100), {});
      }
    if (s.pesos)
      for (const t of ["G1", "G2", "G3"]) {
        const a = await animal(t);
        await ev(a, "peso", daysAgo(70), { kg: 100, method: "Báscula" });
        await ev(a, "peso", daysAgo(10), { kg: 130, method: "Báscula" });
      }
    return o?.id as string;
  });
  return { org, email };
}

async function compare(email: string, org: string): Promise<BenchmarkDto> {
  const login = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    headers: H,
    payload: { email, password: PASSWORD },
  });
  const cookie = `sid=${login.cookies.find((c) => c.name === "sid")?.value}`;
  const res = await app.inject({
    method: "GET",
    url: `/v1/comparacion?organizationId=${org}&species=bovino`,
    headers: { cookie },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as BenchmarkDto;
}

const metric = (b: BenchmarkDto, k: string) => b.metrics.find((m) => m.key === k);

let viewer: { org: string; email: string };
let hidden: { org: string; email: string };
let lonely: { org: string; email: string };

beforeAll(async () => {
  db = await createPgliteDb();
  app = await buildApp({ db });
  viewer = await seedOrg({
    name: "Mi Finca",
    department: "Córdoba",
    consent: true,
    prenadas: 6,
    litros: 7.5,
    partos: true,
    pesos: true,
  });
  // Cinco vecinas que autorizaron: 3, 4, 5, 6 y 7 preñadas de 10.
  for (const [i, p] of [3, 4, 5, 6, 7].entries())
    await seedOrg({ name: `Vecina ${i}`, department: "cordoba", consent: true, prenadas: p });
  // Una vecina que no autorizó (y otra que nunca respondió) no entran, aunque tengan datos.
  await seedOrg({ name: "Reservada", department: "Córdoba", consent: false, prenadas: 10 });
  await seedOrg({ name: "Sin respuesta", department: "Córdoba", consent: null, prenadas: 10 });
  hidden = await seedOrg({ name: "No aporta", department: "Córdoba", consent: false, prenadas: 5 });
  lonely = await seedOrg({ name: "Llanera", department: "Meta", consent: true, prenadas: 9 });
  clearBenchmarkCache();
}, 120_000);

afterAll(async () => {
  await app.close();
  await db.close();
});

describe("comparación con la región", () => {
  it("percentiles con interpolación", () => {
    expect(quantile([30, 40, 50, 60, 70], 0.5)).toBe(50);
    expect(quantile([30, 40, 50, 60, 70], 0.25)).toBe(40);
    expect(quantile([1, 2], 0.5)).toBe(1.5);
  });

  it("compara con las fincas del departamento que autorizaron, sin contarse a sí misma", async () => {
    const b = await compare(viewer.email, viewer.org);
    expect(b).toMatchObject({ region: "Córdoba", contributes: true, sample: false });
    expect(metric(b, "prenez")).toMatchObject({
      mine: 60,
      peers: { scope: "region", n: 5, p25: 40, median: 50, p75: 60 },
    });
    expect(metric(b, "leche")?.mine).toBe(7.5);
    expect(metric(b, "iep")?.mine).toBe(400);
    expect(metric(b, "gdp")?.mine).toBe(500);
    // Pocas fincas con ese dato: no se muestra un grupo que permita identificar a alguien.
    expect(metric(b, "leche")?.peers).toBeNull();
  });

  it("quien no aporta ve sus propios indicadores, pero no los de las demás", async () => {
    const b = await compare(hidden.email, hidden.org);
    expect(b.contributes).toBe(false);
    expect(metric(b, "prenez")).toMatchObject({ mine: 50, peers: null });
  });

  it("si su departamento no alcanza el mínimo, compara con el país", async () => {
    const b = await compare(lonely.email, lonely.org);
    expect(metric(b, "prenez")?.peers).toMatchObject({ scope: "pais", label: "Colombia", n: 6 });
  });
});
