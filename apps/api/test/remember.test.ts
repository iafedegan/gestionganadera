import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { type Db, createPgliteDb } from "../src/db.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const H = { "x-requested-with": "ganaderia" };

beforeAll(async () => {
  db = await createPgliteDb();
  app = await buildApp({ db, ask: null });
  const hash = await hashPassword("clave-de-prueba-123");
  await db.admin(async (q) => {
    const [o] = await q<{ id: string }>(
      "INSERT INTO organization (name) VALUES ('R') RETURNING id",
    );
    const [u] = await q<{ id: string }>(
      "INSERT INTO app_user (email, display_name, password_hash) VALUES ('r@x.local','R',$1) RETURNING id",
      [hash],
    );
    await q(
      "INSERT INTO membership (user_id, organization_id, role) VALUES ($1,$2,'propietario')",
      [u?.id, o?.id],
    );
  });
}, 60_000);

afterAll(async () => {
  await app.close();
  await db.close();
});

const loginAs = (remember?: boolean) =>
  app.inject({
    method: "POST",
    url: "/v1/auth/login",
    headers: H,
    payload: { email: "r@x.local", password: "clave-de-prueba-123", remember },
  });

const sid = (res: { cookies: { name: string; value: string; maxAge?: number }[] }) =>
  res.cookies.find((c) => c.name === "sid");
const hoursLeft = async (token: string) => {
  const [row] = await db.admin((q) =>
    q<{ h: number }>(
      `SELECT round(extract(epoch FROM (expires_at - now())) / 3600)::int AS h FROM session
        WHERE token_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`,
      [token],
    ),
  );
  return row?.h ?? 0;
};

describe("sesión que queda abierta hasta cerrar sesión", () => {
  it("dura 12 horas sin recordar y 400 días recordada (la app siempre la recuerda)", async () => {
    const normal = await loginAs();
    expect(sid(normal)?.maxAge).toBe(12 * 3600);
    const kept = await loginAs(true);
    expect(sid(kept)?.maxAge).toBe(400 * 24 * 3600);
    expect(await hoursLeft(sid(kept)?.value as string)).toBeGreaterThan(399 * 24);
  });

  it("se renueva cada vez que la app abre: queda abierta mientras se use", async () => {
    // Una sesión corta (p. ej. la de registrarse) pasa a durar 400 días al abrir la app instalada.
    const token = sid(await loginAs())?.value as string;
    const cookie = `sid=${token}`;
    expect(await hoursLeft(token)).toBeLessThanOrEqual(12);
    const plain = await app.inject({ url: "/v1/auth/me", headers: { ...H, cookie } });
    expect(plain.statusCode).toBe(200);
    expect(await hoursLeft(token)).toBeLessThanOrEqual(12);
    const keep = await app.inject({ url: "/v1/auth/me?keep=1", headers: { ...H, cookie } });
    expect(keep.statusCode).toBe(200);
    expect(sid(keep)?.maxAge).toBe(400 * 24 * 3600);
    expect(await hoursLeft(token)).toBeGreaterThan(399 * 24);
  });

  it("cerrar sesión la termina y no se puede revivir", async () => {
    const token = sid(await loginAs(true))?.value as string;
    const cookie = `sid=${token}`;
    await app.inject({ method: "POST", url: "/v1/auth/logout", headers: { ...H, cookie } });
    const after = await app.inject({ url: "/v1/auth/me?keep=1", headers: { ...H, cookie } });
    expect(after.statusCode).toBe(401);
  });
});
