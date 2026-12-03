import { Building2, LogOut, PawPrint, RefreshCw, ShieldCheck, Tractor, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DataTable, Panel, Stat, Tabs } from "./kit";
import { type AdminOverview, api } from "./lib/api";
import { useApp } from "./state";

type Tab = "usuarios" | "ganaderias" | "fincas" | "actividad";

const fecha = (v: string | null) =>
  v
    ? new Date(v).toLocaleString("es-CO", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
const n = (v: number) => v.toLocaleString("es-CO");

/** Zona de administración de la plataforma: todo lo que hay en la aplicación, solo lectura. */
export function AdminPanel() {
  const { logout } = useApp();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>("usuarios");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.adminOverview());
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar la información.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const t = data?.totals;
  return (
    <main className="admin-zone" style={{ padding: 16, maxWidth: 1200, margin: "0 auto" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void logout()}>
          <LogOut size={18} aria-hidden="true" /> Cerrar sesión
        </button>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>
          <RefreshCw size={16} className={loading ? "spin" : ""} aria-hidden="true" /> Actualizar
        </button>
      </div>
      <h1 style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <ShieldCheck size={28} aria-hidden="true" /> Administración
      </h1>
      <p className="lc-sub">Toda la información de la plataforma. Solo lectura.</p>

      {error && (
        <p role="alert" className="login-alert">
          {error}
        </p>
      )}
      {!data && !error && <p>Cargando…</p>}

      {t && data && (
        <>
          <div className="kit-stats" style={{ margin: "16px 0" }}>
            <Stat
              label="Usuarios"
              value={n(t.users)}
              meta={`${t.newUsers7d} nuevos en 7 días · ${t.newUsers30d} en 30`}
              icon={<Users size={20} />}
            />
            <Stat
              label="Ganaderías"
              value={n(t.organizations)}
              meta={`${t.pendingOnboarding} sin terminar el asistente`}
              icon={<Building2 size={20} />}
              tone="azul"
            />
            <Stat label="Fincas" value={n(t.farms)} icon={<Tractor size={20} />} tone="ambar" />
            <Stat
              label="Animales activos"
              value={n(t.animals)}
              meta={`${n(t.events)} eventos registrados`}
              icon={<PawPrint size={20} />}
              tone="violeta"
            />
            <Stat label="Usuarios con sesión abierta" value={n(t.activeSessions)} />
          </div>

          <Tabs
            value={tab}
            onChange={(k) => setTab(k as Tab)}
            tabs={[
              { key: "usuarios", label: "Usuarios", badge: data.users.length },
              { key: "ganaderias", label: "Ganaderías", badge: data.organizations.length },
              { key: "fincas", label: "Fincas", badge: data.farms.length },
              { key: "actividad", label: "Actividad" },
            ]}
          />

          {tab === "usuarios" && (
            <Panel title="Usuarios" sub="Todas las cuentas registradas." wide>
              <DataTable
                rows={data.users}
                search={(u) => `${u.name} ${u.email} ${u.organizations.join(" ")}`}
                placeholder="Buscar por nombre, correo o ganadería"
                cols={[
                  {
                    key: "n",
                    label: "Nombre",
                    render: (u) => <b>{u.name}</b>,
                    sort: (u) => u.name,
                  },
                  { key: "e", label: "Correo", render: (u) => u.email, sort: (u) => u.email },
                  {
                    key: "o",
                    label: "Ganadería (rol)",
                    render: (u) => u.organizations.join(", ") || "—",
                  },
                  {
                    key: "s",
                    label: "Estado",
                    render: (u) =>
                      u.disabled
                        ? "Desactivado"
                        : u.onboardingPending
                          ? "Sin terminar asistente"
                          : "Activo",
                  },
                  {
                    key: "c",
                    label: "Registro",
                    render: (u) => fecha(u.createdAt),
                    sort: (u) => u.createdAt ?? "",
                  },
                  {
                    key: "l",
                    label: "Último ingreso",
                    render: (u) => fecha(u.lastLogin),
                    sort: (u) => u.lastLogin ?? "",
                  },
                ]}
              />
            </Panel>
          )}

          {tab === "ganaderias" && (
            <Panel title="Ganaderías" sub="Cada cuenta de empresa o ganadería." wide>
              <DataTable
                rows={data.organizations}
                search={(o) => o.name}
                cols={[
                  {
                    key: "n",
                    label: "Nombre",
                    render: (o) => <b>{o.name}</b>,
                    sort: (o) => o.name,
                  },
                  {
                    key: "m",
                    label: "Personas",
                    render: (o) => o.members,
                    sort: (o) => o.members,
                    align: "right",
                  },
                  {
                    key: "f",
                    label: "Fincas",
                    render: (o) => o.farms,
                    sort: (o) => o.farms,
                    align: "right",
                  },
                  {
                    key: "a",
                    label: "Animales",
                    render: (o) => n(o.animals),
                    sort: (o) => o.animals,
                    align: "right",
                  },
                  {
                    key: "e",
                    label: "Eventos",
                    render: (o) => n(o.events),
                    sort: (o) => o.events,
                    align: "right",
                  },
                  {
                    key: "c",
                    label: "Creada",
                    render: (o) => fecha(o.createdAt),
                    sort: (o) => o.createdAt ?? "",
                  },
                  {
                    key: "u",
                    label: "Última actividad",
                    render: (o) => fecha(o.lastActivity),
                    sort: (o) => o.lastActivity ?? "",
                  },
                ]}
              />
            </Panel>
          )}

          {tab === "fincas" && (
            <Panel title="Fincas" sub="Todas las fincas registradas." wide>
              <DataTable
                rows={data.farms}
                search={(f) => `${f.name} ${f.organization} ${f.location ?? ""}`}
                cols={[
                  { key: "n", label: "Finca", render: (f) => <b>{f.name}</b>, sort: (f) => f.name },
                  {
                    key: "o",
                    label: "Ganadería",
                    render: (f) => f.organization,
                    sort: (f) => f.organization,
                  },
                  { key: "l", label: "Ubicación", render: (f) => f.location ?? "—" },
                  {
                    key: "a",
                    label: "Animales",
                    render: (f) => n(f.animals),
                    sort: (f) => f.animals,
                    align: "right",
                  },
                  {
                    key: "c",
                    label: "Creada",
                    render: (f) => fecha(f.createdAt),
                    sort: (f) => f.createdAt ?? "",
                  },
                ]}
              />
            </Panel>
          )}

          {tab === "actividad" && (
            <Panel
              title="Actividad reciente"
              sub="Últimas acciones registradas en la auditoría."
              wide
            >
              <DataTable
                rows={data.activity}
                search={(a) => `${a.organization} ${a.action}`}
                cols={[
                  {
                    key: "t",
                    label: "Cuándo",
                    render: (a) => fecha(a.at),
                    sort: (a) => a.at ?? "",
                  },
                  { key: "o", label: "Ganadería", render: (a) => a.organization },
                  { key: "a", label: "Acción", render: (a) => a.action },
                ]}
              />
            </Panel>
          )}
        </>
      )}
    </main>
  );
}
