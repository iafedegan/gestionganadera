import type Anthropic from "@anthropic-ai/sdk";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { geminiAsk } from "../src/aiKey.js";
import { buildApp } from "../src/app.js";
import type { AskFn } from "../src/assistant.js";
import { hashPassword } from "../src/auth.js";
import { type Db, createPgliteDb } from "../src/db.js";
import { notebookMessages, parseNotebook } from "../src/notebook.js";

const PASSWORD = "clave-de-prueba-123";
const H = { "x-requested-with": "ganaderia" };
// Imagen mínima válida en base64 (el modelo es simulado; solo importa que viaje).
const IMAGE = "A".repeat(400);

describe("parseNotebook", () => {
  const today = "2026-12-10";
  it("acepta lo que cumple el contrato y aparta lo dudoso o futuro", () => {
    const text = `\`\`\`json
{"entries":[
  {"type":"leche","tag":"bov 12","date":"2026-12-10","liters":8.5,"shift":"Mañana","raw":"BOV 12  8,5"},
  {"type":"leche","tag":"BOV-13","date":null,"liters":350,"shift":null,"raw":"BOV-13 350"},
  {"type":"peso","tag":"NOV-2","date":"2026-12-24","kg":300,"raw":"NOV-2 300 kg 24/12"},
  {"type":"dx","tag":"V-7","date":"2026-12-01","result":"Preñada","raw":"V-7 P+"}
],"unreadable":["Bov ?? 7 L","Ivermectina lote 3"]}
\`\`\``;
    const r = parseNotebook(text, today);
    expect(r?.entries).toEqual([
      {
        type: "leche",
        tag: "BOV 12",
        date: "2026-12-10",
        liters: 8.5,
        shift: "Mañana",
        raw: "BOV 12  8,5",
      },
      { type: "dx", tag: "V-7", date: "2026-12-01", result: "Preñada", raw: "V-7 P+" },
    ]);
    // 350 litros no es posible y la fecha futura no se acepta: pasan a revisión manual.
    expect(r?.unreadable).toEqual([
      "BOV-13 350",
      "NOV-2 300 kg 24/12",
      "Bov ?? 7 L",
      "Ivermectina lote 3",
    ]);
  });

  it("sin JSON no hay lectura", () => {
    expect(parseNotebook("No veo ninguna planilla.", today)).toBeNull();
  });
});

describe("mensajes con imagen", () => {
  it("la foto viaja como imagen y Gemini la recibe como inlineData", async () => {
    const messages = notebookMessages({ image: IMAGE, mediaType: "image/jpeg" }, "2026-12-10", [
      "BOV-1",
    ]);
    const content = messages[0]?.content as Anthropic.ContentBlockParam[];
    expect(content[0]).toMatchObject({ type: "image", source: { data: IMAGE } });
    let sent: { contents: { parts: unknown[] }[] } | null = null;
    const fakeFetch = (async (_url: string, init: { body: string }) => {
      sent = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }),
      );
    }) as unknown as typeof fetch;
    await geminiAsk("clave", "gemini-x", fakeFetch)({ system: "s", messages });
    expect((sent as unknown as { contents: { parts: unknown[] }[] }).contents[0]?.parts[0]).toEqual(
      { inlineData: { mimeType: "image/jpeg", data: IMAGE } },
    );
  });
});

describe("POST /v1/asistente/cuaderno", () => {
  let db: Db;
  let app: FastifyInstance;
  let org: string;
  let owner: string;
  let tech: string;
  const calls: Parameters<AskFn>[0][] = [];
  const fakeAsk: AskFn = async (input) => {
    calls.push(input);
    return {
      text: '{"entries":[{"type":"peso","tag":"BOV-1","date":null,"kg":410,"raw":"BOV-1 410"}],"unreadable":[]}',
      inputTokens: 900,
      outputTokens: 60,
      refused: false,
    };
  };

  async function user(email: string, role: string) {
    const hash = await hashPassword(PASSWORD);
    await db.admin(async (q) => {
      const [u] = await q<{ id: string }>(
        "INSERT INTO app_user (email, display_name, password_hash) VALUES ($1,$1,$2) RETURNING id",
        [email, hash],
      );
      await q("INSERT INTO membership (user_id, organization_id, role) VALUES ($1,$2,$3)", [
        u?.id,
        org,
        role,
      ]);
    });
    const res = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      headers: H,
      payload: { email, password: PASSWORD },
    });
    return `sid=${res.cookies.find((c) => c.name === "sid")?.value}`;
  }

  beforeAll(async () => {
    db = await createPgliteDb();
    app = await buildApp({ db, ask: fakeAsk });
    org = await db.admin(async (q) => {
      const [o] = await q<{ id: string }>(
        "INSERT INTO organization (name) VALUES ('Cuaderno') RETURNING id",
      );
      const [f] = await q<{ id: string }>(
        "INSERT INTO farm (organization_id, code, name, species_present) VALUES ($1,'F1','F1',ARRAY['bovino']) RETURNING id",
        [o?.id],
      );
      const [u] = await q<{ id: string }>(
        "INSERT INTO app_user (email, display_name, password_hash) VALUES ('seed@c.local','s','!') RETURNING id",
      );
      await q(
        "INSERT INTO animal (id, organization_id, farm_id, tag, species, sex, category, created_by) VALUES (gen_random_uuid(),$1,$2,'BOV-1','bovino','hembra','vaca',$3)",
        [o?.id, f?.id, u?.id],
      );
      return o?.id as string;
    });
    owner = await user("dueno@c.local", "propietario");
    tech = await user("tecnico@c.local", "tecnico");
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  const read = (cookie: string, payload: object) =>
    app.inject({
      method: "POST",
      url: "/v1/asistente/cuaderno",
      headers: { ...H, cookie },
      payload,
    });

  it("devuelve los registros propuestos y le da a la IA los aretes de la finca", async () => {
    const res = await read(owner, { organizationId: org, image: IMAGE, mediaType: "image/jpeg" });
    expect(res.statusCode).toBe(200);
    expect(res.json().entries).toEqual([
      { type: "peso", tag: "BOV-1", date: null, kg: 410, raw: "BOV-1 410" },
    ]);
    const text = (calls[0]?.messages[0]?.content as Anthropic.ContentBlockParam[])[1] as {
      text: string;
    };
    expect(text.text).toContain("BOV-1");
  });

  it("valida la foto", async () => {
    const res = await read(owner, {
      organizationId: org,
      image: "no-es-base64!",
      mediaType: "image/jpeg",
    });
    expect(res.statusCode).toBe(400);
  });

  it("el asesor técnico también registra eventos; quien no es de la ganadería, no", async () => {
    expect(
      (await read(tech, { organizationId: org, image: IMAGE, mediaType: "image/jpeg" })).statusCode,
    ).toBe(200);
    const other = await read(owner, {
      organizationId: "00000000-0000-4000-8000-000000000000",
      image: IMAGE,
      mediaType: "image/jpeg",
    });
    expect(other.statusCode).toBe(403);
  });
});
