import { createHash } from "node:crypto";
import {
  type AnimalDto,
  type AnimalEventDto,
  AnimalEventPayload,
  type Category,
  ErrorCodes,
  type Sex,
  type Species,
  type TransferAccept,
  type TransferAction,
  type TransferAnimalDto,
  type TransferCreate,
  type TransferDto,
  type TransferPreview,
  type TransferStatus,
} from "@ganaderia/contracts";
import { can, uuidv7 } from "@ganaderia/domain";
import { appendAudit } from "./audit.js";
import { type AuthUser, type Membership, grants } from "./auth.js";
import type { Db, Q } from "./db.js";
import { pushChange, todayIn } from "./sync.js";
import { newCode, normalizeCode } from "./team.js";

/**
 * Traspaso de animales entre ganaderías con su historia completa:
 * 1. Quien entrega elige los animales y recibe un código (vence en 72 horas).
 * 2. Quien recibe escribe el código, revisa los animales y escoge la finca de destino.
 * 3. Quien entrega confirma. Solo entonces, en una sola transacción, los animales quedan
 *    «vendidos» en una ganadería y entran en la otra con sus registros.
 * Los costos de la historia sanitaria no viajan: son datos económicos de quien entrega.
 */

const HOURS = 72;
const TZ = "America/Bogota";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Registros que viajan con el animal: los del contrato de eventos (sin entradas ni salidas). */
const HISTORY = [
  "servicio",
  "celo",
  "dx",
  "parto",
  "aborto",
  "secado",
  "leche",
  "peso",
  "salud",
  "cmt",
];

export interface TransferFail {
  ok: false;
  status: number;
  code: string;
  message: string;
}
const fail = (status: number, code: string, message: string): TransferFail => ({
  ok: false,
  status,
  code,
  message,
});

const day = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "string" ? v.slice(0, 10) : null;
const stamp = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString() : typeof v === "string" ? new Date(v).toISOString() : null;

/** Puede entregar o recibir quien gestiona la finca (propietario o administrador). */
const managesOrg = (ms: Membership[], orgId: string) =>
  ms.some((m) => m.organizationId === orgId && can(m.role, "farm.write"));

interface TransferRow {
  id: string;
  seller_org_id: string;
  seller_farm_id: string;
  animal_ids: string[];
  note: string | null;
  status: TransferStatus;
  created_at: Date | string;
  expires_at: Date | string;
  buyer_org_id: string | null;
  buyer_farm_id: string | null;
  accepted_by: string | null;
  accepted_at: Date | string | null;
  closed_at: Date | string | null;
  expired: boolean;
}

const SELECT_T = `SELECT t.*, (t.status = 'pendiente' AND t.expires_at <= now()) AS expired
  FROM animal_transfer t`;

async function lockOrgs(q: Q, ...orgs: string[]) {
  // Mismo candado que las escrituras de cada ganadería, en orden fijo para no bloquearse.
  for (const o of [...new Set(orgs)].sort())
    await q("SELECT pg_advisory_xact_lock(hashtext($1))", [o]);
}

async function animalsOf(q: Q, ids: string[]): Promise<TransferAnimalDto[]> {
  const rows = await q<{
    tag: string;
    species: Species;
    sex: Sex;
    category: Category;
    birth_date: unknown;
    events: number | string;
  }>(
    `SELECT a.tag, a.species, a.sex, a.category, a.birth_date,
            (SELECT count(*) FROM animal_event e
              WHERE e.animal_id = a.id AND e.type = ANY($2::text[])) AS events
       FROM animal a WHERE a.id = ANY($1::uuid[]) ORDER BY a.tag`,
    [ids, HISTORY],
  );
  return rows.map((r) => ({
    tag: r.tag,
    species: r.species,
    sex: r.sex,
    category: r.category,
    birthDate: day(r.birth_date),
    events: Number(r.events),
  }));
}

async function names(q: Q, orgs: (string | null)[], farms: (string | null)[]) {
  const o = await q<{ id: string; name: string }>(
    "SELECT id, name FROM organization WHERE id = ANY($1::uuid[])",
    [orgs.filter(Boolean)],
  );
  const f = await q<{ id: string; name: string }>(
    "SELECT id, name FROM farm WHERE id = ANY($1::uuid[])",
    [farms.filter(Boolean)],
  );
  const map = new Map([...o, ...f].map((r) => [r.id, r.name]));
  return (id: string | null) => (id ? (map.get(id) ?? "—") : null);
}

async function toDto(q: Q, t: TransferRow, side: TransferDto["side"]): Promise<TransferDto> {
  const name = await names(
    q,
    [t.seller_org_id, t.buyer_org_id],
    [t.seller_farm_id, t.buyer_farm_id],
  );
  return {
    id: t.id,
    side,
    status: t.expired ? "vencida" : t.status,
    sellerOrganization: name(t.seller_org_id) ?? "—",
    sellerFarm: name(t.seller_farm_id) ?? "—",
    buyerOrganization: name(t.buyer_org_id),
    buyerFarm: name(t.buyer_farm_id),
    animals: await animalsOf(q, t.animal_ids),
    note: t.note,
    createdAt: stamp(t.created_at) as string,
    expiresAt: stamp(t.expires_at) as string,
    acceptedAt: stamp(t.accepted_at),
    completedAt: t.status === "completada" ? stamp(t.closed_at) : null,
  };
}

export async function createTransfer(
  db: Db,
  user: AuthUser,
  memberships: Membership[],
  input: TransferCreate,
): Promise<{ ok: true; code: string; transfer: TransferDto } | TransferFail> {
  const org = input.organizationId;
  if (!grants(memberships, org, "farm.write", input.farmId))
    return fail(
      403,
      ErrorCodes.PERMISO_DENEGADO,
      "Solo el propietario o el administrador entregan animales.",
    );
  const ids = [...new Set(input.animalIds)];
  return db.admin(async (q) => {
    await lockOrgs(q, org);
    const rows = await q<{ id: string; tag: string; farm_id: string; status: string }>(
      "SELECT id, tag, farm_id, status FROM animal WHERE organization_id = $1 AND id = ANY($2::uuid[])",
      [org, ids],
    );
    if (rows.length !== ids.length)
      return fail(400, ErrorCodes.ANIMAL_NO_EXISTE, "Algún animal no existe en esta ganadería.");
    const off = rows.find((r) => r.farm_id !== input.farmId || r.status !== "activo");
    if (off)
      return fail(
        400,
        ErrorCodes.ANIMAL_INACTIVO,
        `El animal ${off.tag} no está activo en esta finca.`,
      );
    const busy = await q(
      `SELECT 1 FROM animal_transfer
        WHERE seller_org_id = $1 AND animal_ids && $2::uuid[]
          AND (status = 'aceptada' OR (status = 'pendiente' AND expires_at > now()))
        LIMIT 1`,
      [org, ids],
    );
    if (busy.length > 0)
      return fail(
        409,
        ErrorCodes.TRASPASO_ABIERTO,
        "Alguno de estos animales ya está en un traspaso abierto. Ciérrelo antes de crear otro.",
      );
    const code = newCode();
    const [row] = await q<TransferRow>(
      `INSERT INTO animal_transfer (code_hash, seller_org_id, seller_farm_id, animal_ids, note, created_by, expires_at)
       VALUES ($1,$2,$3,$4::uuid[],$5,$6, now() + make_interval(hours => $7))
       RETURNING *, false AS expired`,
      [sha256(normalizeCode(code)), org, input.farmId, ids, input.note ?? null, user.id, HOURS],
    );
    const t = row as TransferRow;
    await appendAudit(q, org, {
      userId: user.id,
      action: "animal.transfer.create",
      entity: "transfer",
      entityId: t.id,
      detail: { animals: ids.length, farmId: input.farmId },
    });
    return { ok: true as const, code, transfer: await toDto(q, t, "vende") };
  });
}

async function findOpen(q: Q, code: string, lock = false): Promise<TransferRow | undefined> {
  const [t] = await q<TransferRow>(
    `${SELECT_T} WHERE t.code_hash = $1 AND t.status = 'pendiente' AND t.expires_at > now()${lock ? " FOR UPDATE" : ""}`,
    [sha256(normalizeCode(code))],
  );
  return t;
}

const OWN = fail(
  400,
  ErrorCodes.TRASPASO_INVALIDO,
  "Ese código es de su propia ganadería: compártalo con quien recibe los animales.",
);
const BAD_CODE = fail(
  404,
  ErrorCodes.TRASPASO_INVALIDO,
  "El código no existe, ya se usó o venció. Pida uno nuevo a quien entrega los animales.",
);

export async function previewTransfer(
  db: Db,
  memberships: Membership[],
  code: string,
): Promise<{ ok: true; preview: TransferPreview } | TransferFail> {
  return db.admin(async (q) => {
    const t = await findOpen(q, code);
    if (!t) return BAD_CODE;
    if (memberships.some((m) => m.organizationId === t.seller_org_id)) return OWN;
    const dto = await toDto(q, t, "compra");
    return {
      ok: true as const,
      preview: {
        id: t.id,
        sellerOrganization: dto.sellerOrganization,
        sellerFarm: dto.sellerFarm,
        animals: dto.animals,
        note: t.note,
        expiresAt: dto.expiresAt,
      },
    };
  });
}

/** Aretes que ya están activos en la ganadería que recibe. */
async function tagClash(q: Q, buyerOrg: string, animalIds: string[]): Promise<string[]> {
  const rows = await q<{ tag: string }>(
    `SELECT b.tag FROM animal b
      WHERE b.organization_id = $1 AND b.status = 'activo'
        AND b.tag IN (SELECT a.tag FROM animal a WHERE a.id = ANY($2::uuid[]))
      ORDER BY b.tag`,
    [buyerOrg, animalIds],
  );
  return rows.map((r) => r.tag);
}

/** La finca de destino debe manejar las especies que llegan. */
async function speciesGap(q: Q, farmId: string, animalIds: string[]): Promise<string | null> {
  const [f] = await q<{ name: string; species_present: string[] }>(
    "SELECT name, species_present FROM farm WHERE id = $1",
    [farmId],
  );
  const sp = await q<{ species: string }>(
    "SELECT DISTINCT species FROM animal WHERE id = ANY($1::uuid[])",
    [animalIds],
  );
  const missing = sp.map((r) => r.species).filter((s) => !f?.species_present.includes(s));
  if (missing.length === 0) return null;
  return `La finca ${f?.name ?? ""} no tiene registrados ${missing.includes("bufalino") ? "búfalos" : "bovinos"}. Agréguelos en los datos de la finca o elija otra.`;
}

export async function acceptTransfer(
  db: Db,
  user: AuthUser,
  memberships: Membership[],
  input: TransferAccept,
): Promise<{ ok: true; transfer: TransferDto } | TransferFail> {
  const org = input.organizationId;
  if (!grants(memberships, org, "farm.write", input.farmId))
    return fail(
      403,
      ErrorCodes.PERMISO_DENEGADO,
      "Solo el propietario o el administrador reciben animales.",
    );
  return db.admin(async (q) => {
    const t = await findOpen(q, input.code, true);
    if (!t) return BAD_CODE;
    if (t.seller_org_id === org || memberships.some((m) => m.organizationId === t.seller_org_id))
      return OWN;
    const farm = await q("SELECT 1 FROM farm WHERE id = $1 AND organization_id = $2", [
      input.farmId,
      org,
    ]);
    if (farm.length === 0)
      return fail(400, ErrorCodes.FINCA_NO_AUTORIZADA, "La finca no es de su ganadería.");
    const clash = await tagClash(q, org, t.animal_ids);
    if (clash.length > 0)
      return fail(
        409,
        ErrorCodes.TAG_DUPLICADO,
        `Ya tiene animales activos con los aretes ${clash.join(", ")}. Corríjalos antes de aceptar.`,
      );
    const gap = await speciesGap(q, input.farmId, t.animal_ids);
    if (gap) return fail(400, ErrorCodes.VALIDACION, gap);
    await lockOrgs(q, org);
    const [row] = await q<TransferRow>(
      `UPDATE animal_transfer
          SET status = 'aceptada', buyer_org_id = $2, buyer_farm_id = $3, accepted_by = $4, accepted_at = now()
        WHERE id = $1 RETURNING *, false AS expired`,
      [t.id, org, input.farmId, user.id],
    );
    await appendAudit(q, org, {
      userId: user.id,
      action: "animal.transfer.accept",
      entity: "transfer",
      entityId: t.id,
      detail: { animals: t.animal_ids.length, farmId: input.farmId },
    });
    return { ok: true as const, transfer: await toDto(q, row as TransferRow, "compra") };
  });
}

interface AnimalRow {
  id: string;
  farm_id: string;
  tag: string;
  species: Species;
  sex: Sex;
  category: Category;
  status: string;
  birth_date: unknown;
  birth_date_precision: "exacta" | "estimada" | null;
  mother_id: string | null;
  father_id: string | null;
  notes: string | null;
}

interface EventRow {
  animal_id: string;
  type: string;
  occurred_on: unknown;
  tz: string;
  payload: Record<string, unknown>;
}

/** Madres y padres del mismo lote primero: la cría nueva debe poder apuntar a ellos. */
function parentsFirst(rows: AnimalRow[]): AnimalRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: AnimalRow[] = [];
  const seen = new Set<string>();
  const visit = (r: AnimalRow, depth: number) => {
    if (seen.has(r.id) || depth > 50) return;
    for (const p of [r.mother_id, r.father_id]) {
      const parent = p ? byId.get(p) : undefined;
      if (parent) visit(parent, depth + 1);
    }
    seen.add(r.id);
    out.push(r);
  };
  for (const r of rows) visit(r, 0);
  return out;
}

const birthOf = (a: AnimalRow) => {
  const d = day(a.birth_date);
  return d && a.birth_date_precision ? { date: d, precision: a.birth_date_precision } : null;
};

export async function confirmTransfer(
  db: Db,
  user: AuthUser,
  memberships: Membership[],
  id: string,
  input: TransferAction,
): Promise<{ ok: true; transfer: TransferDto; moved: number; events: number } | TransferFail> {
  const seller = input.organizationId;
  return db.admin(async (q) => {
    const [t] = await q<TransferRow>(`${SELECT_T} WHERE t.id = $1 FOR UPDATE`, [id]);
    if (!t || t.seller_org_id !== seller)
      return fail(404, ErrorCodes.NO_ENCONTRADO, "El traspaso no existe.");
    if (!grants(memberships, seller, "farm.write", t.seller_farm_id))
      return fail(
        403,
        ErrorCodes.PERMISO_DENEGADO,
        "Solo el propietario o el administrador confirman la entrega.",
      );
    if (t.status !== "aceptada" || !t.buyer_org_id || !t.buyer_farm_id)
      return fail(
        409,
        ErrorCodes.TRASPASO_ESTADO,
        t.status === "pendiente"
          ? "Quien recibe aún no ha aceptado el código."
          : "Este traspaso ya está cerrado.",
      );
    const buyer = t.buyer_org_id;
    const buyerFarm = t.buyer_farm_id;
    const receiver = t.accepted_by ?? user.id;
    await lockOrgs(q, seller, buyer);

    // Lecturas en contexto administrativo (dos ganaderías); las escrituras, con RLS.
    const animals = await q<AnimalRow>(
      "SELECT * FROM animal WHERE organization_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE",
      [seller, t.animal_ids],
    );
    const off =
      animals.length !== t.animal_ids.length
        ? "uno de los animales"
        : animals.find((a) => a.status !== "activo" || a.farm_id !== t.seller_farm_id)?.tag;
    if (off)
      return fail(
        409,
        ErrorCodes.ANIMAL_INACTIVO,
        `El animal ${off} ya no está activo en la finca. Cancele y cree otro traspaso.`,
      );
    const clash = await tagClash(q, buyer, t.animal_ids);
    if (clash.length > 0)
      return fail(
        409,
        ErrorCodes.TAG_DUPLICADO,
        `Quien recibe ya tiene activos los aretes ${clash.join(", ")}.`,
      );
    const events = await q<EventRow>(
      `SELECT animal_id, type, occurred_on, tz, payload FROM animal_event
        WHERE organization_id = $1 AND animal_id = ANY($2::uuid[])
        ORDER BY occurred_on, recorded_at`,
      [seller, t.animal_ids],
    );
    const parentIds = animals.flatMap((a) => [a.mother_id, a.father_id]).filter(Boolean);
    const parentTag = new Map(
      (
        await q<{ id: string; tag: string }>(
          "SELECT id, tag FROM animal WHERE id = ANY($1::uuid[])",
          [parentIds],
        )
      ).map((r) => [r.id, r.tag]),
    );
    const name = await names(q, [seller, buyer], []);
    const sellerName = name(seller) ?? "—";
    const buyerName = name(buyer) ?? "—";
    const today = todayIn();
    const source = `traspaso:${t.id}`;
    const entryOf = (animalId: string) => {
      const e = events.filter((x) => x.animal_id === animalId && x.type === "entrada").at(-1);
      return e
        ? {
            reason: (e.payload.reason ?? "inventario_inicial") as NonNullable<
              AnimalDto["entry"]
            >["reason"],
            occurredAt: day(e.occurred_on) as string,
            origin: (e.payload.origin as string | null) ?? null,
          }
        : null;
    };

    await q("SET LOCAL ROLE app_rw");

    // 1. Quien entrega: los animales quedan vendidos, con su salida registrada.
    await q("SELECT set_config('app.org_id', $1, true)", [seller]);
    await q("UPDATE animal SET status = 'vendido' WHERE id = ANY($1::uuid[])", [t.animal_ids]);
    for (const a of animals) {
      await q(
        `INSERT INTO animal_event (organization_id, farm_id, animal_id, type, occurred_on, tz, user_id, source, payload)
         VALUES ($1,$2,$3,'salida',$4,$5,$6,$7,$8)`,
        [
          seller,
          a.farm_id,
          a.id,
          today,
          TZ,
          user.id,
          source,
          JSON.stringify({ reason: "venta", transferId: t.id, to: buyerName }),
        ],
      );
      const dto: AnimalDto = {
        id: a.id,
        organizationId: seller,
        farmId: a.farm_id,
        tag: a.tag,
        species: a.species,
        sex: a.sex,
        category: a.category,
        status: "vendido",
        birthDate: birthOf(a),
        motherId: a.mother_id,
        fatherId: a.father_id,
        notes: a.notes,
        entry: entryOf(a.id),
      };
      await pushChange(q, seller, a.farm_id, "animal", a.id, dto);
    }
    await appendAudit(q, seller, {
      userId: user.id,
      action: "animal.transfer.out",
      entity: "transfer",
      entityId: t.id,
      detail: { animals: animals.length, to: buyerName },
    });

    // 2. Quien recibe: animales nuevos con su historia; la genealogía del lote se conserva.
    await q("SELECT set_config('app.org_id', $1, true)", [buyer]);
    const newId = new Map(animals.map((a) => [a.id, uuidv7()]));
    let copied = 0;
    for (const a of parentsFirst(animals)) {
      const id2 = newId.get(a.id) as string;
      const parent = (p: string | null) => (p ? (newId.get(p) ?? null) : null);
      const outside = (p: string | null, label: string) =>
        p && !newId.has(p) && parentTag.get(p) ? `${label}: ${parentTag.get(p)}` : "";
      const notes = [
        a.notes ?? "",
        `Procedencia: ${sellerName} (traspaso del ${today})`,
        outside(a.mother_id, "Madre"),
        outside(a.father_id, "Padre"),
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 500);
      const birth = birthOf(a);
      await q(
        `INSERT INTO animal (id, organization_id, farm_id, tag, species, sex, category, birth_date,
                             birth_date_precision, mother_id, father_id, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id2,
          buyer,
          buyerFarm,
          a.tag,
          a.species,
          a.sex,
          a.category,
          birth?.date ?? null,
          birth?.precision ?? null,
          parent(a.mother_id),
          parent(a.father_id),
          notes,
          receiver,
        ],
      );
      await q(
        `INSERT INTO animal_event (organization_id, farm_id, animal_id, type, occurred_on, tz, user_id, source, payload)
         VALUES ($1,$2,$3,'entrada',$4,$5,$6,$7,$8)`,
        [
          buyer,
          buyerFarm,
          id2,
          today,
          TZ,
          receiver,
          source,
          JSON.stringify({ reason: "compra", origin: sellerName, transferId: t.id }),
        ],
      );
      const dto: AnimalDto = {
        id: id2,
        organizationId: buyer,
        farmId: buyerFarm,
        tag: a.tag,
        species: a.species,
        sex: a.sex,
        category: a.category,
        status: "activo",
        birthDate: birth,
        motherId: parent(a.mother_id),
        fatherId: parent(a.father_id),
        notes,
        entry: { reason: "compra", occurredAt: today, origin: sellerName },
      };
      await pushChange(q, buyer, buyerFarm, "animal", id2, dto);

      for (const e of events) {
        if (e.animal_id !== a.id || !HISTORY.includes(e.type)) continue;
        const data =
          e.type === "salud"
            ? { ...e.payload, cost: null }
            : (e.payload as Record<string, unknown>);
        const parsed = AnimalEventPayload.safeParse({
          id: uuidv7(),
          animalId: id2,
          occurredOn: day(e.occurred_on),
          type: e.type,
          data,
        });
        if (!parsed.success) continue;
        const p = parsed.data;
        await q(
          `INSERT INTO animal_event (id, organization_id, farm_id, animal_id, type, occurred_on, tz, user_id, source, payload)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            p.id,
            buyer,
            buyerFarm,
            id2,
            p.type,
            p.occurredOn,
            e.tz,
            receiver,
            source,
            JSON.stringify(p.data),
          ],
        );
        const ev: AnimalEventDto = {
          ...p,
          organizationId: buyer,
          farmId: buyerFarm,
          recordedBy: `Historial de ${sellerName}`,
        };
        await pushChange(q, buyer, buyerFarm, "animal_event", p.id, ev);
        copied++;
      }
    }
    await appendAudit(q, buyer, {
      userId: user.id,
      action: "animal.transfer.in",
      entity: "transfer",
      entityId: t.id,
      detail: { animals: animals.length, events: copied, from: sellerName },
    });

    await q("RESET ROLE");
    const [done] = await q<TransferRow>(
      `UPDATE animal_transfer
          SET status = 'completada', closed_by = $2, closed_at = now(), result = $3
        WHERE id = $1 RETURNING *, false AS expired`,
      [t.id, user.id, JSON.stringify(Object.fromEntries(newId))],
    );
    return {
      ok: true as const,
      transfer: await toDto(q, done as TransferRow, "vende"),
      moved: animals.length,
      events: copied,
    };
  });
}

/** Quien entrega cancela mientras no confirme; quien recibe puede rechazar lo que aceptó. */
export async function closeTransfer(
  db: Db,
  user: AuthUser,
  memberships: Membership[],
  id: string,
  input: TransferAction,
): Promise<{ ok: true; transfer: TransferDto } | TransferFail> {
  const org = input.organizationId;
  return db.admin(async (q) => {
    const [t] = await q<TransferRow>(`${SELECT_T} WHERE t.id = $1 FOR UPDATE`, [id]);
    const side = t?.seller_org_id === org ? "vende" : t?.buyer_org_id === org ? "compra" : null;
    if (!t || !side) return fail(404, ErrorCodes.NO_ENCONTRADO, "El traspaso no existe.");
    const farm = side === "vende" ? t.seller_farm_id : t.buyer_farm_id;
    if (!grants(memberships, org, "farm.write", farm))
      return fail(403, ErrorCodes.PERMISO_DENEGADO, "No tiene permiso sobre este traspaso.");
    const open = side === "vende" ? ["pendiente", "aceptada"] : ["aceptada"];
    if (!open.includes(t.status))
      return fail(409, ErrorCodes.TRASPASO_ESTADO, "Este traspaso ya está cerrado.");
    await lockOrgs(q, org);
    const [row] = await q<TransferRow>(
      `UPDATE animal_transfer SET status = $2, closed_by = $3, closed_at = now()
        WHERE id = $1 RETURNING *, false AS expired`,
      [t.id, side === "vende" ? "cancelada" : "rechazada", user.id],
    );
    await appendAudit(q, org, {
      userId: user.id,
      action: side === "vende" ? "animal.transfer.cancel" : "animal.transfer.reject",
      entity: "transfer",
      entityId: t.id,
    });
    return { ok: true as const, transfer: await toDto(q, row as TransferRow, side) };
  });
}

export async function listTransfers(
  db: Db,
  memberships: Membership[],
  orgId: string,
): Promise<{ ok: true; items: TransferDto[] } | TransferFail> {
  if (!managesOrg(memberships, orgId))
    return fail(
      403,
      ErrorCodes.PERMISO_DENEGADO,
      "Solo el propietario o el administrador ven los traspasos.",
    );
  return db.admin(async (q) => {
    const rows = await q<TransferRow>(
      `${SELECT_T} WHERE t.seller_org_id = $1 OR t.buyer_org_id = $1 ORDER BY t.created_at DESC LIMIT 50`,
      [orgId],
    );
    const items: TransferDto[] = [];
    for (const t of rows)
      items.push(await toDto(q, t, t.seller_org_id === orgId ? "vende" : "compra"));
    return { ok: true as const, items };
  });
}
