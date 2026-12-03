import type { Db } from "./db.js";

/**
 * Administración de la plataforma: analítica de solo lectura sobre todas las cuentas,
 * ganaderías, fincas y actividad. `admin@fng.com` siempre es administrador; la variable
 * `PLATFORM_ADMINS` (correos separados por coma) agrega otros.
 */
export function platformAdmins(raw = process.env.PLATFORM_ADMINS): Set<string> {
  return new Set(
    `admin@fng.com,${raw ?? ""}`
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isPlatformAdmin(email: string, admins = platformAdmins()): boolean {
  return admins.has(email.trim().toLowerCase());
}

export type DemoScope = "real" | "demo" | "all";

const DEMO_DOMAIN = "@demo.ganaderia.local";
const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);
const num = (v: unknown): number => Number(v ?? 0);
const DAY = 86_400_000;
const day = (d: Date | string): string => new Date(d).toISOString().slice(0, 10);

/** Una consulta que puede fallar sin tumbar el resto del panel (p. ej. una tabla aún sin migrar). */
async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

function lastDays(n: number): string[] {
  const out: string[] = [];
  const t = Date.now();
  for (let i = n - 1; i >= 0; i--) out.push(day(new Date(t - i * DAY)));
  return out;
}

function tally<T>(
  rows: T[],
  key: (r: T) => string | null | undefined,
  w: (r: T) => number = () => 1,
) {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = key(r)?.trim() || "Sin dato";
    m.set(k, (m.get(k) ?? 0) + w(r));
  }
  return [...m.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
}

interface OrgData {
  farms: {
    id: string;
    name: string;
    location_text: string | null;
    production_focus: string | null;
    production_system: string | null;
    total_area_ha: number | null;
    livestock_area_ha: number | null;
    latitude: number | null;
    longitude: number | null;
    created_at: Date;
    animals: string;
  }[];
  animals: { species: string; sex: string; category: string; status: string; n: string }[];
  eventsByType: { type: string; n: string; n7: string; n30: string }[];
  eventsPerDay: { d: Date | string; n: string }[];
  eventsByUser: { user_id: string; n: string; last: Date | null }[];
  lastActivity: Date | null;
  supplies: number;
  recent: { at: Date; action: string }[];
}

async function loadOrg(db: Db, orgId: string): Promise<OrgData> {
  return db.tenant(orgId, async (q) => {
    const farms = await q<OrgData["farms"][number]>(
      `SELECT f.id, f.name, f.location_text, f.production_focus, f.production_system,
              f.total_area_ha, f.livestock_area_ha, f.latitude, f.longitude, f.created_at,
              (SELECT count(*) FROM animal a WHERE a.farm_id = f.id AND a.status = 'activo') AS animals
         FROM farm f ORDER BY f.created_at`,
    );
    const animals = await q<OrgData["animals"][number]>(
      "SELECT species, sex, category, status, count(*) AS n FROM animal GROUP BY 1,2,3,4",
    );
    const eventsByType = await q<OrgData["eventsByType"][number]>(
      `SELECT type, count(*) AS n,
              count(*) FILTER (WHERE recorded_at > now() - interval '7 days') AS n7,
              count(*) FILTER (WHERE recorded_at > now() - interval '30 days') AS n30
         FROM animal_event GROUP BY type`,
    );
    const eventsPerDay = await q<OrgData["eventsPerDay"][number]>(
      `SELECT recorded_at::date AS d, count(*) AS n FROM animal_event
        WHERE recorded_at > now() - interval '30 days' GROUP BY 1`,
    );
    const eventsByUser = await q<OrgData["eventsByUser"][number]>(
      "SELECT user_id, count(*) AS n, max(recorded_at) AS last FROM animal_event GROUP BY user_id",
    );
    const [act] = await q<{ last: Date | null }>("SELECT max(at) AS last FROM audit_log");
    const [sup] = await q<{ n: string }>("SELECT count(*) AS n FROM supply");
    const recent = await q<OrgData["recent"][number]>(
      "SELECT at, action FROM audit_log ORDER BY at DESC LIMIT 8",
    );
    return {
      farms,
      animals,
      eventsByType,
      eventsPerDay,
      eventsByUser,
      lastActivity: act?.last ?? null,
      supplies: num(sup?.n),
      recent,
    };
  });
}

const EMPTY_ORG: OrgData = {
  farms: [],
  animals: [],
  eventsByType: [],
  eventsPerDay: [],
  eventsByUser: [],
  lastActivity: null,
  supplies: 0,
  recent: [],
};

export async function platformOverview(db: Db, scope: DemoScope = "all") {
  // ── Identidad (tablas sin RLS) ──────────────────────────────────────────
  const ident = await db.admin(async (q) => {
    const users = await q<{
      id: string;
      email: string;
      display_name: string;
      created_at: Date;
      disabled_at: Date | null;
      onboarding_pending: boolean;
      job_role: string | null;
      experience_years: number | null;
      phone: string | null;
      last_login: Date | null;
      sessions: string;
    }>(
      `SELECT u.id, u.email, u.display_name, u.created_at, u.disabled_at, u.onboarding_pending,
              u.job_role, u.experience_years, u.phone,
              (SELECT max(s.created_at) FROM session s WHERE s.user_id = u.id) AS last_login,
              (SELECT count(*) FROM session s WHERE s.user_id = u.id) AS sessions
         FROM app_user u ORDER BY u.created_at DESC`,
    );
    const orgs = await q<{
      id: string;
      name: string;
      created_at: Date;
      kind: string | null;
      department: string | null;
      municipality: string | null;
      goals: string[] | null;
    }>(
      `SELECT id, name, created_at, kind, department, municipality, goals
         FROM organization ORDER BY created_at DESC`,
    );
    const members = await q<{ user_id: string; organization_id: string; role: string }>(
      "SELECT user_id, organization_id, role FROM membership",
    );
    const sessionsPerDay = await q<{ d: Date | string; users: string }>(
      `SELECT created_at::date AS d, count(DISTINCT user_id) AS users
         FROM session WHERE created_at > now() - interval '30 days' GROUP BY 1`,
    );
    const [open] = await q<{ n: string }>(
      "SELECT count(DISTINCT user_id) AS n FROM session WHERE revoked_at IS NULL AND expires_at > now()",
    );
    const [a7] = await q<{ n: string }>(
      "SELECT count(DISTINCT user_id) AS n FROM session WHERE created_at > now() - interval '7 days'",
    );
    const [a30] = await q<{ n: string }>(
      "SELECT count(DISTINCT user_id) AS n FROM session WHERE created_at > now() - interval '30 days'",
    );
    return {
      users,
      orgs,
      members,
      sessionsPerDay,
      open: num(open?.n),
      a7: num(a7?.n),
      a30: num(a30?.n),
    };
  });

  // ── Muestra vs reales ───────────────────────────────────────────────────
  const isDemoUser = (email: string) => email.endsWith(DEMO_DOMAIN);
  const userById = new Map(ident.users.map((u) => [u.id, u]));
  const membersByOrg = new Map<string, typeof ident.members>();
  for (const m of ident.members) {
    const l = membersByOrg.get(m.organization_id) ?? [];
    l.push(m);
    membersByOrg.set(m.organization_id, l);
  }
  const orgIsDemo = (o: { id: string; name: string }) => {
    const n = o.name.toLowerCase();
    if (n.includes("demostrativa") || n.includes("(muestra)")) return true;
    const ms = membersByOrg.get(o.id) ?? [];
    return ms.length > 0 && ms.every((m) => isDemoUser(userById.get(m.user_id)?.email ?? ""));
  };
  const keepUser = (email: string) =>
    scope === "all" || (scope === "demo" ? isDemoUser(email) : !isDemoUser(email));
  const keepOrg = (o: { id: string; name: string }) =>
    scope === "all" || (scope === "demo" ? orgIsDemo(o) : !orgIsDemo(o));

  const users = ident.users.filter((u) => keepUser(u.email));
  const orgs = ident.orgs.filter(keepOrg);
  const orgIds = new Set(orgs.map((o) => o.id));
  const userIds = new Set(users.map((u) => u.id));

  // ── Datos por ganadería (RLS: una a una, en tandas) ─────────────────────
  const data = new Map<string, OrgData>();
  for (let i = 0; i < orgs.length; i += 6) {
    await Promise.all(
      orgs.slice(i, i + 6).map(async (o) => {
        data.set(o.id, await safe(() => loadOrg(db, o.id), EMPTY_ORG));
      }),
    );
  }

  // ── Tablas con RLS no forzada (el servicio las lee sin contexto) ────────
  const assistant = await safe(
    () =>
      db.admin((q) =>
        q<{ organization_id: string; day: Date | string; questions: number; tokens: string }>(
          `SELECT organization_id, day, questions, (input_tokens + output_tokens) AS tokens
             FROM assistant_usage WHERE day > current_date - 30`,
        ),
      ),
    [],
  );
  const alerts = await safe(
    () =>
      db.admin((q) =>
        q<{ organization_id: string; reason: string; created_at: Date; ack_at: Date | null }>(
          "SELECT organization_id, reason, created_at, ack_at FROM urgent_alert ORDER BY created_at DESC LIMIT 500",
        ),
      ),
    [],
  );
  const cases = await safe(
    () =>
      db.admin((q) =>
        q<{ organization_id: string; topic: string; status: string; created_at: Date }>(
          "SELECT organization_id, topic, status, created_at FROM tech_case",
        ),
      ),
    [],
  );
  const posts = await safe(
    () =>
      db.admin((q) =>
        q<{ topic: string; created_at: Date; author_id: string }>(
          "SELECT topic, created_at, author_id FROM community_post",
        ),
      ),
    [],
  );
  const consent = await safe(
    () =>
      db.admin((q) =>
        q<{ user_id: string; sector_analysis: boolean; share_technical: boolean }>(
          `SELECT DISTINCT ON (user_id) user_id, sector_analysis, share_technical
             FROM data_consent ORDER BY user_id, accepted_at DESC`,
        ),
      ),
    [],
  );
  const requests = await safe(
    () =>
      db.admin((q) =>
        q<{ user_id: string; kind: string; status: string; created_at: Date }>(
          "SELECT user_id, kind, status, created_at FROM data_request ORDER BY created_at DESC LIMIT 100",
        ),
      ),
    [],
  );

  // ── Agregados ───────────────────────────────────────────────────────────
  const days = lastDays(30);
  const evByDay = new Map<string, number>();
  const animalsAll: OrgData["animals"] = [];
  const typeAgg = new Map<string, { n: number; n7: number; n30: number }>();
  const eventsByUser = new Map<string, { n: number; last: Date | null }>();
  const farms: {
    id: string;
    organization: string;
    organizationId: string;
    name: string;
    location: string | null;
    focus: string | null;
    system: string | null;
    areaHa: number | null;
    livestockHa: number | null;
    lat: number | null;
    lon: number | null;
    animals: number;
    stockingRate: number | null;
    createdAt: string | null;
  }[] = [];

  const orgRows = orgs.map((o) => {
    const d = data.get(o.id) ?? EMPTY_ORG;
    const animals = d.animals
      .filter((a) => a.status === "activo")
      .reduce((s, a) => s + num(a.n), 0);
    const events = d.eventsByType.reduce((s, e) => s + num(e.n), 0);
    const events7 = d.eventsByType.reduce((s, e) => s + num(e.n7), 0);
    const events30 = d.eventsByType.reduce((s, e) => s + num(e.n30), 0);
    for (const a of d.animals) animalsAll.push(a);
    for (const e of d.eventsByType) {
      const t = typeAgg.get(e.type) ?? { n: 0, n7: 0, n30: 0 };
      t.n += num(e.n);
      t.n7 += num(e.n7);
      t.n30 += num(e.n30);
      typeAgg.set(e.type, t);
    }
    for (const e of d.eventsPerDay) evByDay.set(day(e.d), (evByDay.get(day(e.d)) ?? 0) + num(e.n));
    for (const e of d.eventsByUser) {
      const cur = eventsByUser.get(e.user_id) ?? { n: 0, last: null };
      cur.n += num(e.n);
      if (e.last && (!cur.last || e.last > cur.last)) cur.last = e.last;
      eventsByUser.set(e.user_id, cur);
    }
    let areaHa = 0;
    for (const f of d.farms) {
      areaHa += f.total_area_ha ?? 0;
      const lh = f.livestock_area_ha ?? null;
      farms.push({
        id: f.id,
        organization: o.name,
        organizationId: o.id,
        name: f.name,
        location: f.location_text,
        focus: f.production_focus,
        system: f.production_system,
        areaHa: f.total_area_ha,
        livestockHa: lh,
        lat: f.latitude,
        lon: f.longitude,
        animals: num(f.animals),
        stockingRate: lh && lh > 0 ? Math.round((num(f.animals) / lh) * 100) / 100 : null,
        createdAt: iso(f.created_at),
      });
    }
    const members = membersByOrg.get(o.id) ?? [];
    const last = d.lastActivity ?? null;
    const idleDays = last ? Math.floor((Date.now() - new Date(last).getTime()) / DAY) : null;
    const aiQ = assistant
      .filter((a) => a.organization_id === o.id)
      .reduce((s, a) => s + num(a.questions), 0);
    // Salud 0–100: configurada (finca, ubicación, animales) y con uso reciente.
    let health = 0;
    if (d.farms.length > 0) health += 20;
    if (d.farms.some((f) => f.latitude != null)) health += 15;
    if (animals > 0) health += 20;
    if (events > 0) health += 15;
    if (events30 > 0) health += 20;
    if (members.length > 1) health += 10;
    return {
      id: o.id,
      name: o.name,
      demo: orgIsDemo(o),
      kind: o.kind,
      department: o.department,
      municipality: o.municipality,
      createdAt: iso(o.created_at),
      members: members.length,
      farms: d.farms.length,
      animals,
      events,
      events7,
      events30,
      areaHa: Math.round(areaHa * 10) / 10,
      supplies: d.supplies,
      lastActivity: iso(last),
      idleDays,
      aiQuestions30d: aiQ,
      alerts: alerts.filter((a) => a.organization_id === o.id).length,
      cases: cases.filter((c) => c.organization_id === o.id).length,
      health,
    };
  });

  const active = animalsAll.filter((a) => a.status === "activo");
  const sumN = (r: { n: string }) => num(r.n);
  const since = (arr: { created_at: Date }[], d: number) =>
    arr.filter((x) => Date.now() - new Date(x.created_at).getTime() < d * DAY).length;

  // Embudo de activación sobre las cuentas propietarias.
  const orgRow = new Map(orgRows.map((o) => [o.id, o]));
  const owners = users.filter((u) =>
    ident.members.some((m) => m.user_id === u.id && m.role === "propietario"),
  );
  const ownerOrgs = (uid: string) =>
    ident.members
      .filter((m) => m.user_id === uid && m.role === "propietario")
      .map((m) => orgRow.get(m.organization_id))
      .filter((o): o is (typeof orgRows)[number] => Boolean(o));
  const funnelOf = (pred: (o: (typeof orgRows)[number]) => boolean) =>
    owners.filter((u) => ownerOrgs(u.id).some(pred)).length;
  const located = new Set(farms.filter((f) => f.lat != null).map((f) => f.organizationId));
  const funnel = [
    { label: "Se registraron", value: owners.length },
    { label: "Terminaron el asistente", value: owners.filter((u) => !u.onboarding_pending).length },
    { label: "Registraron una finca", value: funnelOf((o) => o.farms > 0) },
    { label: "Ubicaron la finca", value: funnelOf((o) => located.has(o.id)) },
    { label: "Cargaron animales", value: funnelOf((o) => o.animals > 0) },
    { label: "Registraron eventos", value: funnelOf((o) => o.events > 0) },
    { label: "Activos en 30 días", value: funnelOf((o) => o.events30 > 0) },
  ];

  const userRows = users.map((u) => {
    const mem = ident.members.filter((m) => m.user_id === u.id && orgIds.has(m.organization_id));
    const ev = eventsByUser.get(u.id);
    return {
      id: u.id,
      email: u.email,
      name: u.display_name,
      phone: u.phone,
      jobRole: u.job_role,
      experienceYears: u.experience_years,
      demo: isDemoUser(u.email),
      createdAt: iso(u.created_at),
      lastLogin: iso(u.last_login),
      sessions: num(u.sessions),
      disabled: u.disabled_at != null,
      onboardingPending: u.onboarding_pending,
      organizations: mem.map((m) => ({
        id: m.organization_id,
        name: orgRow.get(m.organization_id)?.name ?? "—",
        role: m.role,
      })),
      events: ev?.n ?? 0,
      lastEvent: iso(ev?.last ?? null),
    };
  });

  const regByDay = new Map<string, number>();
  for (const u of users)
    regByDay.set(day(u.created_at), (regByDay.get(day(u.created_at)) ?? 0) + 1);
  const actByDay = new Map(ident.sessionsPerDay.map((r) => [day(r.d), num(r.users)] as const));
  const aiByDay = new Map<string, number>();
  for (const a of assistant)
    if (orgIds.has(a.organization_id))
      aiByDay.set(day(a.day), (aiByDay.get(day(a.day)) ?? 0) + num(a.questions));

  const series = days.map((d) => ({
    day: d,
    registros: regByDay.get(d) ?? 0,
    activos: actByDay.get(d) ?? 0,
    eventos: evByDay.get(d) ?? 0,
    asistente: aiByDay.get(d) ?? 0,
  }));

  const orgAlerts = alerts.filter((a) => orgIds.has(a.organization_id));
  const orgCases = cases.filter((a) => orgIds.has(a.organization_id));
  const orgPosts = posts.filter((p) => userIds.has(p.author_id));
  const myConsent = consent.filter((c) => userIds.has(c.user_id));
  const orgAssistant = assistant.filter((a) => orgIds.has(a.organization_id));
  const totalAnimals = active.reduce((s, a) => s + sumN(a), 0);
  const totalHa = Math.round(farms.reduce((s, f) => s + (f.areaHa ?? 0), 0));

  const sizeBuckets: [string, number, number][] = [
    ["Sin animales", 0, 0],
    ["1–50", 1, 50],
    ["51–200", 51, 200],
    ["201–1.000", 201, 1000],
    ["Más de 1.000", 1001, Number.POSITIVE_INFINITY],
  ];
  const herdSizes = sizeBuckets.map(([label, lo, hi]) => ({
    label,
    value: orgRows.filter((o) => o.animals >= lo && o.animals <= hi).length,
  }));

  const quality = [
    {
      label: "Ganaderías sin finca registrada",
      value: orgRows.filter((o) => o.farms === 0).length,
    },
    { label: "Fincas sin ubicación en el mapa", value: farms.filter((f) => f.lat == null).length },
    { label: "Fincas sin área", value: farms.filter((f) => f.areaHa == null).length },
    { label: "Fincas sin enfoque productivo", value: farms.filter((f) => !f.focus).length },
    { label: "Ganaderías sin animales", value: orgRows.filter((o) => o.animals === 0).length },
    {
      label: "Ganaderías sin actividad en 30 días",
      value: orgRows.filter((o) => o.events30 === 0).length,
    },
    { label: "Usuarios que nunca ingresaron", value: userRows.filter((u) => !u.lastLogin).length },
    {
      label: "Usuarios sin terminar el asistente",
      value: userRows.filter((u) => u.onboardingPending).length,
    },
  ];

  const recent: { at: string | null; organization: string; action: string }[] = [];
  for (const o of orgs)
    for (const r of data.get(o.id)?.recent ?? [])
      recent.push({ at: iso(r.at), organization: o.name, action: r.action });
  recent.sort((a, b) => String(b.at).localeCompare(String(a.at)));

  return {
    generatedAt: new Date().toISOString(),
    scope,
    totals: {
      users: users.length,
      organizations: orgs.length,
      farms: farms.length,
      animals: totalAnimals,
      events: orgRows.reduce((s, o) => s + o.events, 0),
      events7d: orgRows.reduce((s, o) => s + o.events7, 0),
      events30d: orgRows.reduce((s, o) => s + o.events30, 0),
      hectares: totalHa,
      activeSessions: ident.open,
      activeUsers7d: ident.a7,
      activeUsers30d: ident.a30,
      newUsers7d: since(users, 7),
      newUsers30d: since(users, 30),
      pendingOnboarding: users.filter((u) => u.onboarding_pending).length,
      avgAnimalsPerOrg: orgRows.length ? Math.round(totalAnimals / orgRows.length) : 0,
      aiQuestions30d: orgAssistant.reduce((s, a) => s + num(a.questions), 0),
      aiTokens30d: orgAssistant.reduce((s, a) => s + num(a.tokens), 0),
      alerts30d: since(orgAlerts, 30),
      alertsPending: orgAlerts.filter((a) => !a.ack_at).length,
      casesOpen: orgCases.filter((c) => c.status === "abierta").length,
      cases: orgCases.length,
      posts: orgPosts.length,
      consentSector: myConsent.filter((c) => c.sector_analysis).length,
      consentShare: myConsent.filter((c) => c.share_technical).length,
      consentTotal: myConsent.length,
      dataRequestsOpen: requests.filter((r) => userIds.has(r.user_id) && r.status !== "resuelta")
        .length,
      demoUsers: ident.users.filter((u) => isDemoUser(u.email)).length,
      realUsers: ident.users.filter((u) => !isDemoUser(u.email)).length,
    },
    series,
    funnel,
    distributions: {
      species: tally(active, (a) => a.species, sumN),
      sex: tally(active, (a) => a.sex, sumN),
      category: tally(active, (a) => a.category, sumN).slice(0, 10),
      status: tally(animalsAll, (a) => a.status, sumN),
      eventTypes: [...typeAgg.entries()]
        .map(([label, v]) => ({ label, value: v.n, last30d: v.n30, last7d: v.n7 }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 12),
      focus: tally(farms, (f) => f.focus),
      system: tally(farms, (f) => f.system),
      orgKind: tally(orgRows, (o) => o.kind),
      department: tally(orgRows, (o) => o.department),
      jobRole: tally(userRows, (u) => u.jobRole),
      memberRole: tally(
        ident.members.filter((m) => userIds.has(m.user_id) && orgIds.has(m.organization_id)),
        (m) => m.role,
      ),
      herdSizes,
      goals: tally(
        orgs.flatMap((o) => (o.goals ?? []).map((g) => ({ g }))),
        (x) => x.g,
      ).slice(0, 10),
      alertReasons: tally(orgAlerts, (a) => a.reason).slice(0, 8),
      caseTopics: tally(orgCases, (c) => c.topic).slice(0, 8),
      postTopics: tally(orgPosts, (p) => p.topic).slice(0, 8),
    },
    quality,
    users: userRows,
    organizations: orgRows,
    farms,
    requests: requests
      .filter((r) => userIds.has(r.user_id))
      .slice(0, 30)
      .map((r) => ({
        at: iso(r.created_at),
        kind: r.kind,
        status: r.status,
        user: userById.get(r.user_id)?.email ?? "—",
      })),
    activity: recent.slice(0, 60),
  };
}

export type PlatformOverview = Awaited<ReturnType<typeof platformOverview>>;

export interface DeleteResult {
  id: string;
  email: string;
  outcome: "borrado" | "anonimizado" | "protegido" | "no_existe";
  organizationsDeleted: number;
}

const qi = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * Borra cuentas de usuario desde la administración de la plataforma.
 * - Los administradores de la plataforma y quien ejecuta el borrado quedan protegidos.
 * - Las ganaderías donde la persona es la única integrante se borran completas, con todos sus datos.
 * - Si la persona queda referenciada por datos de una ganadería compartida (animales, eventos
 *   inmutables…), no se puede borrar sin dañarlos: la cuenta se anonimiza (sin correo, nombre ni
 *   acceso) y esos datos se conservan.
 * Todo ocurre en una sola transacción y deja constancia en `platform_audit`.
 */
export async function deleteUsers(
  db: Db,
  admin: { id: string; email: string },
  ids: string[],
): Promise<DeleteResult[]> {
  const admins = platformAdmins();
  return db.admin(async (q) => {
    const results: DeleteResult[] = [];
    // Tablas con columna organization_id (datos de cada ganadería) y claves hacia app_user.
    const orgTables = (
      await q<{ t: string }>(
        `SELECT DISTINCT c.table_name AS t FROM information_schema.columns c
           JOIN information_schema.tables x ON x.table_schema = c.table_schema AND x.table_name = c.table_name
          WHERE c.table_schema = current_schema() AND c.column_name = 'organization_id'
            AND x.table_type = 'BASE TABLE' AND c.table_name NOT IN ('organization', 'membership')`,
      )
    ).map((r) => r.t);
    const userRefs = await q<{ tbl: string; col: string }>(
      `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
         FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND c.confrelid = 'app_user'::regclass`,
    );
    const orgTableSet = new Set(orgTables);
    const bare = (t: string) => t.replace(/^.*\./, "").replace(/"/g, "");

    for (const id of ids) {
      const [u] = await q<{ id: string; email: string }>(
        "SELECT id, email FROM app_user WHERE id = $1",
        [id],
      );
      if (!u) {
        results.push({ id, email: "", outcome: "no_existe", organizationsDeleted: 0 });
        continue;
      }
      if (u.id === admin.id || admins.has(u.email.toLowerCase())) {
        results.push({ id, email: u.email, outcome: "protegido", organizationsDeleted: 0 });
        continue;
      }

      // 1. Ganaderías donde es la única persona: se borran completas.
      const sole = await q<{ organization_id: string }>(
        `SELECT m.organization_id FROM membership m
          WHERE m.user_id = $1
            AND NOT EXISTS (SELECT 1 FROM membership o WHERE o.organization_id = m.organization_id AND o.user_id <> $1)`,
        [id],
      );
      for (const { organization_id: orgId } of sole) {
        await q("SELECT set_config('app.org_id', $1, true)", [orgId]);
        for (const t of orgTables) await q(`ALTER TABLE ${qi(t)} DISABLE TRIGGER USER`);
        let pending = [...orgTables];
        for (let pass = 0; pass < 8 && pending.length > 0; pass++) {
          const next: string[] = [];
          for (const t of pending) {
            await q("SAVEPOINT purge");
            try {
              await q(`DELETE FROM ${qi(t)} WHERE organization_id = $1`, [orgId]);
              await q("RELEASE SAVEPOINT purge");
            } catch {
              await q("ROLLBACK TO SAVEPOINT purge");
              next.push(t);
            }
          }
          pending = next;
        }
        for (const t of orgTables) await q(`ALTER TABLE ${qi(t)} ENABLE TRIGGER USER`);
        if (pending.length > 0) throw new Error(`No se pudo vaciar ${pending.join(", ")}.`);
        await q("DELETE FROM membership WHERE organization_id = $1", [orgId]);
        await q("DELETE FROM organization WHERE id = $1", [orgId]);
      }

      // 2. Lo propio de la persona que no es dato de una ganadería.
      for (const r of userRefs) {
        if (orgTableSet.has(bare(r.tbl))) continue;
        await q("SAVEPOINT own");
        try {
          await q(`DELETE FROM ${r.tbl} WHERE ${qi(r.col)} = $1`, [id]);
          await q("RELEASE SAVEPOINT own");
        } catch {
          await q("ROLLBACK TO SAVEPOINT own");
        }
      }

      // 3. La cuenta: se borra; si aún hay datos compartidos que la refieren, se anonimiza.
      let outcome: DeleteResult["outcome"] = "borrado";
      await q("SAVEPOINT acct");
      try {
        await q("DELETE FROM app_user WHERE id = $1", [id]);
        await q("RELEASE SAVEPOINT acct");
      } catch {
        await q("ROLLBACK TO SAVEPOINT acct");
        await q("DELETE FROM membership WHERE user_id = $1", [id]);
        await q(
          `UPDATE app_user
              SET email = 'eliminado-' || id::text || '@eliminado.invalid',
                  display_name = 'Usuario eliminado', password_hash = '!', disabled_at = now(),
                  phone = NULL, job_role = NULL, onboarding_pending = false
            WHERE id = $1`,
          [id],
        );
        outcome = "anonimizado";
      }
      results.push({ id, email: u.email, outcome, organizationsDeleted: sole.length });
    }

    await q(
      "INSERT INTO platform_audit (admin_email, action, detail) VALUES ($1, 'usuarios.borrar', $2::jsonb)",
      [
        admin.email,
        JSON.stringify({
          results: results.map((r) => ({
            email: r.email,
            outcome: r.outcome,
            orgs: r.organizationsDeleted,
          })),
        }),
      ],
    );
    return results;
  });
}
