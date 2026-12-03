import type { Db } from "./db.js";

/**
 * Administración de la plataforma: una vista de solo lectura de todas las cuentas,
 * ganaderías, fincas y actividad. Solo para los correos de `PLATFORM_ADMINS`
 * (variable de entorno, separados por coma).
 */
/** Sin la variable, el administrador por defecto es admin@fng.com. */
export function platformAdmins(raw = process.env.PLATFORM_ADMINS ?? "admin@fng.com"): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isPlatformAdmin(email: string, admins = platformAdmins()): boolean {
  return admins.has(email.trim().toLowerCase());
}

const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);
const num = (v: unknown): number => Number(v ?? 0);

export async function platformOverview(db: Db) {
  const ident = await db.admin(async (q) => {
    const users = await q<{
      id: string;
      email: string;
      display_name: string;
      created_at: Date;
      disabled_at: Date | null;
      onboarding_pending: boolean;
      last_login: Date | null;
      orgs: string[] | null;
    }>(
      `SELECT u.id, u.email, u.display_name, u.created_at, u.disabled_at, u.onboarding_pending,
              (SELECT max(s.created_at) FROM session s WHERE s.user_id = u.id) AS last_login,
              (SELECT array_agg(o.name || ' (' || m.role || ')' ORDER BY o.name)
                 FROM membership m JOIN organization o ON o.id = m.organization_id
                WHERE m.user_id = u.id) AS orgs
         FROM app_user u
        ORDER BY u.created_at DESC`,
    );
    const orgs = await q<{ id: string; name: string; created_at: Date; members: string }>(
      `SELECT o.id, o.name, o.created_at,
              (SELECT count(*) FROM membership m WHERE m.organization_id = o.id) AS members
         FROM organization o
        ORDER BY o.created_at DESC`,
    );
    const [act] = await q<{ active: string }>(
      "SELECT count(DISTINCT user_id) AS active FROM session WHERE revoked_at IS NULL AND expires_at > now()",
    );
    return { users, orgs, activeSessions: num(act?.active) };
  });

  // Los datos de cada ganadería están protegidos por organización (RLS): se leen una por una.
  const orgs = [];
  const farms = [];
  const activity = [];
  let animals = 0;
  let events = 0;
  for (const o of ident.orgs) {
    const d = await db.tenant(o.id, async (q) => {
      const f = await q<{
        id: string;
        name: string;
        location_text: string | null;
        created_at: Date;
        animals: string;
      }>(
        `SELECT f.id, f.name, f.location_text, f.created_at,
                (SELECT count(*) FROM animal a WHERE a.farm_id = f.id AND a.status = 'activo') AS animals
           FROM farm f ORDER BY f.created_at`,
      );
      const [c] = await q<{ animals: string; events: string; last: Date | null }>(
        `SELECT (SELECT count(*) FROM animal WHERE status = 'activo') AS animals,
                (SELECT count(*) FROM animal_event) AS events,
                (SELECT max(at) FROM audit_log) AS last`,
      );
      const a = await q<{ at: Date; action: string }>(
        "SELECT at, action FROM audit_log ORDER BY at DESC LIMIT 15",
      );
      return { f, c, a };
    });
    animals += num(d.c?.animals);
    events += num(d.c?.events);
    orgs.push({
      id: o.id,
      name: o.name,
      createdAt: iso(o.created_at),
      members: num(o.members),
      farms: d.f.length,
      animals: num(d.c?.animals),
      events: num(d.c?.events),
      lastActivity: iso(d.c?.last),
    });
    for (const f of d.f)
      farms.push({
        id: f.id,
        organization: o.name,
        name: f.name,
        location: f.location_text,
        animals: num(f.animals),
        createdAt: iso(f.created_at),
      });
    for (const x of d.a) activity.push({ at: iso(x.at), organization: o.name, action: x.action });
  }
  activity.sort((a, b) => String(b.at).localeCompare(String(a.at)));

  const since = (days: number) =>
    ident.users.filter((u) => Date.now() - new Date(u.created_at).getTime() < days * 86_400_000)
      .length;

  return {
    totals: {
      users: ident.users.length,
      organizations: ident.orgs.length,
      farms: farms.length,
      animals,
      events,
      activeSessions: ident.activeSessions,
      newUsers7d: since(7),
      newUsers30d: since(30),
      pendingOnboarding: ident.users.filter((u) => u.onboarding_pending).length,
    },
    users: ident.users.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.display_name,
      createdAt: iso(u.created_at),
      lastLogin: iso(u.last_login),
      disabled: u.disabled_at != null,
      onboardingPending: u.onboarding_pending,
      organizations: u.orgs ?? [],
    })),
    organizations: orgs,
    farms,
    activity: activity.slice(0, 60),
  };
}

export type PlatformOverview = Awaited<ReturnType<typeof platformOverview>>;
