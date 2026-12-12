import type { AnimalDto, AnimalEventDto, PullResponse, TransferDto } from "@ganaderia/contracts";
import { uuidv7 } from "@ganaderia/domain";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { type Db, createPgliteDb } from "../src/db.js";

const PASSWORD = "clave-de-prueba-123";
const H = { "x-requested-with": "ganaderia" };

let db: Db;
let app: FastifyInstance;
let orgA: string;
let orgB: string;
let farmA: string;
let farmB: string;
let farmB2: string;
let dueA: string;
let mayA: string;
let dueB: string;

async function addUser(email: string, orgId: string, role: string) {
  const hash = await hashPassword(PASSWORD);
  await db.admin(async (q) => {
    const rows = await q<{ id: string }>(
      "INSERT INTO app_user (email, display_name, password_hash) VALUES ($1,$1,$2) RETURNING id",
      [email, hash],
    );
    await q("INSERT INTO membership (user_id, organization_id, role) VALUES ($1,$2,$3)", [
      rows[0]?.id,
      orgId,
      role,
    ]);
  });
}

async function loginAs(email: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    headers: H,
    payload: { email, password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  return `sid=${res.cookies.find((x) => x.name === "sid")?.value}`;
}

const now = () => new Date().toISOString();
const ids: Record<string, string> = {};

function register(tag: string, extra: Record<string, unknown> = {}) {
  ids[tag] = uuidv7();
  return {
    id: uuidv7(),
    type: "animal.register",
    clientTs: now(),
    payload: {
      id: ids[tag],
      farmId: farmA,
      tag,
      species: "bovino",
      sex: "hembra",
      category: "vaca",
      birthDate: { date: "2020-03-01", precision: "exacta" },
      entry: { reason: "inventario_inicial", occurredAt: "2026-01-10" },
      ...extra,
    },
  };
}
const event = (tag: string, type: string, occurredOn: string, data: object) => ({
  id: uuidv7(),
  type: "animal.event.record",
  clientTs: now(),
  payload: { id: uuidv7(), animalId: ids[tag], occurredOn, type, data },
});

async function call(cookie: string, method: "GET" | "POST", url: string, payload?: object) {
  const res = await app.inject({
    method,
    url,
    headers: { ...H, cookie },
    ...(payload ? { payload } : {}),
  });
  return { status: res.statusCode, body: res.json() };
}

async function pull(cookie: string, orgId: string): Promise<PullResponse> {
  return (await call(cookie, "GET", `/v1/sync/pull?organizationId=${orgId}&limit=500`)).body;
}

beforeAll(async () => {
  db = await createPgliteDb();
  app = await buildApp({ db });
  const made = await db.admin(async (q) => {
    const org = async (name: string) =>
      (
        await q<{ id: string }>("INSERT INTO organization (name) VALUES ($1) RETURNING id", [name])
      )[0]?.id as string;
    const farm = async (o: string, code: string, species: string[]) =>
      (
        await q<{ id: string }>(
          "INSERT INTO farm (organization_id, code, name, species_present) VALUES ($1,$2,$2,$3) RETURNING id",
          [o, code, species],
        )
      )[0]?.id as string;
    const a = await org("Hacienda Vendedora");
    const b = await org("Finca Compradora");
    return {
      a,
      b,
      fa: await farm(a, "La Vega", ["bovino", "bufalino"]),
      fb: await farm(b, "El Llano", ["bovino"]),
      fb2: await farm(b, "Las Palmas", ["bovino", "bufalino"]),
    };
  });
  orgA = made.a;
  orgB = made.b;
  farmA = made.fa;
  farmB = made.fb;
  farmB2 = made.fb2;
  await addUser("dueno-a@test.local", orgA, "propietario");
  await addUser("mayordomo-a@test.local", orgA, "mayordomo");
  await addUser("dueno-b@test.local", orgB, "propietario");
  dueA = await loginAs("dueno-a@test.local");
  mayA = await loginAs("mayordomo-a@test.local");
  dueB = await loginAs("dueno-b@test.local");

  const madre = register("M-1");
  const res = await call(dueA, "POST", "/v1/sync/push", {
    organizationId: orgA,
    deviceId: "dispositivo-prueba",
    commands: [
      madre,
      register("C-1", {
        category: "ternero",
        motherId: ids["M-1"],
        birthDate: { date: "2026-08-01", precision: "exacta" },
        entry: { reason: "nacimiento", occurredAt: "2026-08-01" },
      }),
      register("BU-9", { species: "bufalino" }),
      register("V-3"),
    ],
  });
  expect(res.body.results.every((r: { status: string }) => r.status === "accepted")).toBe(true);
  const ev = await call(dueA, "POST", "/v1/sync/push", {
    organizationId: orgA,
    deviceId: "dispositivo-prueba",
    commands: [
      event("M-1", "servicio", "2026-02-01", { via: "IA", sire: "Zeus (GYR-1)" }),
      event("M-1", "dx", "2026-03-15", { result: "Preñada", method: "Ecografía" }),
      event("M-1", "salud", "2026-05-01", {
        kind: "Vacunación",
        product: "Aftosa",
        reason: "Ciclo oficial",
        responsible: "Vacunador",
        cost: 4500,
        milkWithdrawalDays: 0,
        meatWithdrawalDays: 0,
      }),
      event("C-1", "peso", "2026-11-01", { kg: 120, method: "Báscula" }),
    ],
  });
  expect(ev.body.results.every((r: { status: string }) => r.status === "accepted")).toBe(true);
}, 60_000);

afterAll(async () => {
  await app.close();
  await db.close();
});

describe("traspaso de animales con historial", () => {
  let code = "";
  let transferId = "";

  it("el mayordomo no entrega animales; el propietario sí y recibe un código", async () => {
    const body = { organizationId: orgA, farmId: farmA, animalIds: [ids["M-1"], ids["C-1"]] };
    expect((await call(mayA, "POST", "/v1/traspasos", body)).status).toBe(403);
    const r = await call(dueA, "POST", "/v1/traspasos", {
      ...body,
      note: "Venta de la vaca y su cría",
    });
    expect(r.status).toBe(201);
    code = r.body.code;
    transferId = r.body.transfer.id;
    expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(r.body.transfer.status).toBe("pendiente");
    // El mismo animal no entra en dos traspasos abiertos.
    const again = await call(dueA, "POST", "/v1/traspasos", body);
    expect(again.status).toBe(409);
  });

  it("quien entrega no puede usar su propio código; quien recibe ve los animales y su historia", async () => {
    expect((await call(dueA, "GET", `/v1/traspasos/codigo/${code}`)).status).toBe(400);
    const r = await call(dueB, "GET", `/v1/traspasos/codigo/${code.toLowerCase()}`);
    expect(r.status).toBe(200);
    expect(r.body.sellerOrganization).toBe("Hacienda Vendedora");
    expect(r.body.animals).toEqual([
      {
        tag: "C-1",
        species: "bovino",
        sex: "hembra",
        category: "ternero",
        birthDate: "2026-08-01",
        events: 1,
      },
      {
        tag: "M-1",
        species: "bovino",
        sex: "hembra",
        category: "vaca",
        birthDate: "2020-03-01",
        events: 3,
      },
    ]);
    expect((await call(dueB, "GET", "/v1/traspasos/codigo/AAAAA-BBBBB")).status).toBe(404);
  });

  it("no se confirma antes de que acepten", async () => {
    const r = await call(dueA, "POST", `/v1/traspasos/${transferId}/confirmar`, {
      organizationId: orgA,
    });
    expect(r.status).toBe(409);
  });

  it("quien recibe acepta escogiendo su finca", async () => {
    const r = await call(dueB, "POST", "/v1/traspasos/aceptar", {
      organizationId: orgB,
      farmId: farmB,
      code,
    });
    expect(r.status).toBe(200);
    expect(r.body.transfer).toMatchObject({
      status: "aceptada",
      buyerFarm: "El Llano",
      side: "compra",
    });
  });

  it("al confirmar, los animales pasan con su historia y la genealogía del lote", async () => {
    const r = await call(dueA, "POST", `/v1/traspasos/${transferId}/confirmar`, {
      organizationId: orgA,
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ moved: 2, events: 4 });
    expect(r.body.transfer.status).toBe("completada");

    // Quien entrega: los dos quedan vendidos.
    const a = await pull(dueA, orgA);
    const sold = a.changes
      .filter((c) => c.entity === "animal")
      .map((c) => c.data as AnimalDto)
      .filter((d) => d.status === "vendido")
      .map((d) => d.tag)
      .sort();
    expect(sold).toEqual(["C-1", "M-1"]);

    // Quien recibe: animales nuevos, activos, en su finca, con la madre enlazada y la historia.
    const b = await pull(dueB, orgB);
    const animals = b.changes.filter((c) => c.entity === "animal").map((c) => c.data as AnimalDto);
    const m = animals.find((x) => x.tag === "M-1") as AnimalDto;
    const c = animals.find((x) => x.tag === "C-1") as AnimalDto;
    expect(m).toMatchObject({ status: "activo", farmId: farmB, organizationId: orgB });
    expect(m.id).not.toBe(ids["M-1"]);
    expect(m.entry).toMatchObject({ reason: "compra", origin: "Hacienda Vendedora" });
    expect(m.notes).toContain("Procedencia: Hacienda Vendedora");
    expect(c.motherId).toBe(m.id);
    const evs = b.changes
      .filter((x) => x.entity === "animal_event")
      .map((x) => x.data as AnimalEventDto);
    expect(evs.map((e) => e.type).sort()).toEqual(["dx", "peso", "salud", "servicio"]);
    const salud = evs.find((e) => e.type === "salud");
    expect(salud?.type === "salud" && salud.data.cost).toBeNull();
    expect(salud?.recordedBy).toBe("Historial de Hacienda Vendedora");
    expect(evs.every((e) => e.organizationId === orgB && e.farmId === farmB)).toBe(true);
  });

  it("las dos cadenas de auditoría quedan íntegras y el traspaso no se repite", async () => {
    for (const [cookie, org] of [
      [dueA, orgA],
      [dueB, orgB],
    ] as const) {
      const v = await call(cookie, "GET", `/v1/audit/verify?organizationId=${org}`);
      expect(v.body.ok).toBe(true);
    }
    const again = await call(dueA, "POST", `/v1/traspasos/${transferId}/confirmar`, {
      organizationId: orgA,
    });
    expect(again.status).toBe(409);
    const list = await call(dueB, "GET", `/v1/traspasos?organizationId=${orgB}`);
    expect((list.body.items as TransferDto[])[0]).toMatchObject({
      side: "compra",
      status: "completada",
      sellerOrganization: "Hacienda Vendedora",
    });
  });

  it("la finca de destino debe manejar la especie; un aceptado se puede rechazar", async () => {
    const r = await call(dueA, "POST", "/v1/traspasos", {
      organizationId: orgA,
      farmId: farmA,
      animalIds: [ids["BU-9"]],
    });
    expect(r.status).toBe(201);
    const bad = await call(dueB, "POST", "/v1/traspasos/aceptar", {
      organizationId: orgB,
      farmId: farmB,
      code: r.body.code,
    });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain("búfalos");
    const ok = await call(dueB, "POST", "/v1/traspasos/aceptar", {
      organizationId: orgB,
      farmId: farmB2,
      code: r.body.code,
    });
    expect(ok.status).toBe(200);
    const rej = await call(dueB, "POST", `/v1/traspasos/${r.body.transfer.id}/cerrar`, {
      organizationId: orgB,
    });
    expect(rej.body.transfer.status).toBe("rechazada");
    // Rechazado, el animal sigue en la ganadería que lo tenía.
    const conf = await call(dueA, "POST", `/v1/traspasos/${r.body.transfer.id}/confirmar`, {
      organizationId: orgA,
    });
    expect(conf.status).toBe(409);
  });

  it("quien entrega puede cancelar; el código cancelado ya no sirve", async () => {
    const r = await call(dueA, "POST", "/v1/traspasos", {
      organizationId: orgA,
      farmId: farmA,
      animalIds: [ids["V-3"]],
    });
    const c = await call(dueA, "POST", `/v1/traspasos/${r.body.transfer.id}/cerrar`, {
      organizationId: orgA,
    });
    expect(c.body.transfer.status).toBe("cancelada");
    const use = await call(dueB, "POST", "/v1/traspasos/aceptar", {
      organizationId: orgB,
      farmId: farmB,
      code: r.body.code,
    });
    expect(use.status).toBe(404);
  });

  it("los animales ya vendidos no se vuelven a entregar", async () => {
    const r = await call(dueA, "POST", "/v1/traspasos", {
      organizationId: orgA,
      farmId: farmA,
      animalIds: [ids["M-1"]],
    });
    expect(r.status).toBe(400);
  });
});
