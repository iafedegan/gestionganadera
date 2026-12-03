import {
  Activity,
  Building2,
  Download,
  LogOut,
  Map as MapIcon,
  PawPrint,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tractor,
  Users,
  Wheat,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { AreaChart, Donut, Empty, FarmMap, Funnel, HBars, Health, n, pct } from "./AdminCharts";
import { DataTable, Panel, Stat, Tabs, downloadCsv } from "./kit";
import { type AdminDeleteResult, type AdminOverview, type AdminScope, api } from "./lib/api";
import { useApp } from "./state";

type Tab = "ganaderias" | "usuarios" | "fincas" | "actividad" | "solicitudes";
type Metric = "activos" | "registros" | "eventos" | "asistente";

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
const hace = (v: string | null) => {
  if (!v) return "nunca";
  const d = Math.floor((Date.now() - new Date(v).getTime()) / 86_400_000);
  return d <= 0 ? "hoy" : d === 1 ? "ayer" : `hace ${d} días`;
};
const ROLE: Record<string, string> = {
  propietario: "Propietario",
  admin_entidad: "Administrador",
  mayordomo: "Mayordomo",
  operario: "Operario",
  veterinario: "Veterinario",
  tecnico: "Técnico",
};

function Card({
  title,
  sub,
  children,
  wide,
}: { title: string; sub?: string; children: ReactNode; wide?: boolean }) {
  return (
    <Panel title={title} {...(sub ? { sub } : {})} {...(wide ? { wide: true } : {})}>
      {children}
    </Panel>
  );
}

function CsvButton({
  name,
  head,
  rows,
}: { name: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={() => downloadCsv(name, head, rows)}
    >
      <Download size={15} aria-hidden="true" /> Exportar CSV
    </button>
  );
}

/** Zona de administración de la plataforma: analítica completa, solo lectura. */
export function AdminPanel() {
  const { logout } = useApp();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [scope, setScope] = useState<AdminScope>("all");
  const [tab, setTab] = useState<Tab>("ganaderias");
  const [metric, setMetric] = useState<Metric>("activos");
  const [orgId, setOrgId] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [word, setWord] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState<string | null>(null);
  const me = useApp().session;

  const protectedUser = useCallback(
    (u: AdminOverview["users"][number]) => u.id === me?.userId || u.email === me?.email,
    [me],
  );
  const toggle = (id: string) =>
    setSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function runDelete() {
    setDeleting(true);
    setDeleteMsg(null);
    try {
      const { results } = await api.adminDeleteUsers([...sel], word);
      const c = (o: AdminDeleteResult["outcome"]) => results.filter((r) => r.outcome === o).length;
      setDeleteMsg(
        `${c("borrado")} borrados, ${c("anonimizado")} anonimizados (tenían datos en ganaderías compartidas), ${c("protegido")} protegidos.`,
      );
      setSel(new Set());
      setConfirming(false);
      setWord("");
      await load(scope);
    } catch (err) {
      setDeleteMsg(err instanceof Error ? err.message : "No se pudo borrar.");
    } finally {
      setDeleting(false);
    }
  }

  const load = useCallback(async (s: AdminScope) => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.adminOverview(s));
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar la información.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void load(scope), [load, scope]);

  const t = data?.totals;
  const org = useMemo(() => data?.organizations.find((o) => o.id === orgId) ?? null, [data, orgId]);
  const series = useMemo(
    () => (data ? data.series.map((s) => ({ day: s.day, value: s[metric] })) : []),
    [data, metric],
  );
  const METRICS: Record<Metric, { label: string; color: string }> = {
    activos: { label: "Usuarios activos por día", color: "#1f7a4d" },
    registros: { label: "Registros nuevos por día", color: "#2b6cb0" },
    eventos: { label: "Eventos registrados por día", color: "#c98a16" },
    asistente: { label: "Preguntas al asistente por día", color: "#6f55c4" },
  };

  return (
    <main style={{ padding: "16px 16px 48px", maxWidth: 1280, margin: "0 auto" }}>
      <div
        style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}
      >
        <h1
          style={{
            display: "flex",
            gap: 10,
            alignItems: "center",
            margin: 0,
            flex: 1,
            minWidth: 220,
          }}
        >
          <ShieldCheck size={30} aria-hidden="true" /> Administración
        </h1>
        {(["all", "real", "demo"] as const).map((s) => (
          <button
            key={s}
            type="button"
            className={scope === s ? "btn btn-primary btn-sm" : "btn btn-ghost btn-sm"}
            aria-pressed={scope === s}
            onClick={() => setScope(s)}
          >
            {s === "all" ? "Todo" : s === "real" ? "Solo reales" : "Solo muestra"}
          </button>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load(scope)}>
          <RefreshCw size={16} className={loading ? "spin" : ""} aria-hidden="true" /> Actualizar
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void logout()}>
          <LogOut size={16} aria-hidden="true" /> Cerrar sesión
        </button>
      </div>
      <p className="lc-sub" style={{ marginTop: 0 }}>
        Toda la información de la plataforma, solo lectura.
        {data && ` Actualizado ${fecha(data.generatedAt)}. `}
        {t && `${n(t.realUsers)} usuarios reales y ${n(t.demoUsers)} de muestra.`}
      </p>

      {error && (
        <p role="alert" className="login-alert">
          {error}
        </p>
      )}
      {!data && !error && <p>Cargando…</p>}

      {t && data && (
        <>
          <div className="kit-stats tight">
            <Stat
              label="Usuarios"
              value={n(t.users)}
              meta={`+${t.newUsers7d} en 7 días · +${t.newUsers30d} en 30`}
              icon={<Users size={20} />}
            />
            <Stat
              label="Activos"
              value={n(t.activeUsers7d)}
              meta={`7 días · ${n(t.activeUsers30d)} en 30 · ${pct(t.activeUsers30d, t.users)} de los usuarios`}
              icon={<Activity size={20} />}
              tone="azul"
            />
            <Stat
              label="Ganaderías"
              value={n(t.organizations)}
              meta={`${t.pendingOnboarding} sin terminar el asistente`}
              icon={<Building2 size={20} />}
              tone="ambar"
            />
            <Stat
              label="Fincas"
              value={n(t.farms)}
              meta={`${n(t.hectares)} ha registradas`}
              icon={<Tractor size={20} />}
            />
            <Stat
              label="Animales activos"
              value={n(t.animals)}
              meta={`${n(t.avgAnimalsPerOrg)} por ganadería`}
              icon={<PawPrint size={20} />}
              tone="violeta"
            />
            <Stat
              label="Eventos"
              value={n(t.events)}
              meta={`${n(t.events30d)} en 30 días · ${n(t.events7d)} en 7`}
              icon={<Wheat size={20} />}
              tone="ambar"
            />
            <Stat
              label="Asistente IA (30 d)"
              value={n(t.aiQuestions30d)}
              meta={`${n(t.aiTokens30d)} tokens`}
              icon={<Sparkles size={20} />}
              tone="violeta"
            />
            <Stat
              label="Alertas urgentes (30 d)"
              value={n(t.alerts30d)}
              meta={`${t.alertsPending} sin atender · ${t.casesOpen} consultas abiertas`}
              icon={<MapIcon size={20} />}
              tone="azul"
            />
          </div>

          <div className="kit-grid2">
            <Card title="Tendencia · 30 días" sub={METRICS[metric].label}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                {(Object.keys(METRICS) as Metric[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={metric === m ? "btn btn-primary btn-sm" : "btn btn-ghost btn-sm"}
                    onClick={() => setMetric(m)}
                  >
                    {m === "activos"
                      ? "Activos"
                      : m === "registros"
                        ? "Registros"
                        : m === "eventos"
                          ? "Eventos"
                          : "Asistente"}
                  </button>
                ))}
              </div>
              <AreaChart data={series} color={METRICS[metric].color} />
            </Card>
            <Card
              title="Embudo de activación"
              sub="De los propietarios que se registran, ¿cuántos llegan a usar la app?"
            >
              <Funnel steps={data.funnel} />
            </Card>
          </div>

          <div className="kit-grid2">
            <Card title="Hato" sub="Animales activos en toda la plataforma">
              <div style={{ display: "grid", gap: 18 }}>
                <Donut data={data.distributions.species} />
                <Donut data={data.distributions.sex} />
              </div>
            </Card>
            <Card title="Categorías y estados">
              <HBars data={data.distributions.category} />
              <h3 style={{ fontSize: 14, margin: "16px 0 8px" }}>Estado de los animales</h3>
              <HBars data={data.distributions.status} color="#c98a16" />
            </Card>
          </div>

          <div className="kit-grid3">
            <Card title="Qué se registra" sub="Tipos de evento · total">
              <HBars
                data={data.distributions.eventTypes}
                color="#c98a16"
                max={10}
                showShare={false}
              />
            </Card>
            <Card title="Enfoque productivo">
              <Donut data={data.distributions.focus} size={130} />
              <h3 style={{ fontSize: 14, margin: "16px 0 8px" }}>Sistema</h3>
              <HBars data={data.distributions.system} color="#2a9d8f" />
            </Card>
            <Card title="Tamaño de las ganaderías" sub="Animales activos por ganadería">
              <HBars
                data={data.distributions.herdSizes}
                color="#6f55c4"
                showShare={false}
                max={6}
              />
              <h3 style={{ fontSize: 14, margin: "16px 0 8px" }}>Tipo de ganadería</h3>
              <HBars data={data.distributions.orgKind} color="#2b6cb0" />
            </Card>
          </div>

          <div className="kit-grid2">
            <Card
              title="Mapa de fincas"
              sub="Cada punto es una finca; el tamaño es la cantidad de animales."
            >
              <FarmMap farms={data.farms} />
            </Card>
            <Card title="Dónde están" sub="Departamento declarado por la ganadería">
              <HBars data={data.distributions.department} color="#2b6cb0" max={10} />
            </Card>
          </div>

          <div className="kit-grid3">
            <Card title="Personas" sub="Quién usa la plataforma">
              <HBars data={data.distributions.jobRole} color="#1f7a4d" max={8} />
              <h3 style={{ fontSize: 14, margin: "16px 0 8px" }}>Rol en la ganadería</h3>
              <HBars
                data={data.distributions.memberRole.map((r) => ({
                  ...r,
                  label: ROLE[r.label] ?? r.label,
                }))}
                color="#6f55c4"
              />
            </Card>
            <Card title="Objetivos de las ganaderías">
              <HBars data={data.distributions.goals} color="#c98a16" max={8} />
              <h3 style={{ fontSize: 14, margin: "16px 0 8px" }}>
                Temas de la comunidad ({n(t.posts)} publicaciones)
              </h3>
              <HBars data={data.distributions.postTopics} color="#2a9d8f" max={6} />
            </Card>
            <Card title="Urgencias y asistencia técnica">
              <HBars data={data.distributions.alertReasons} color="#c0453a" max={6} />
              <h3 style={{ fontSize: 14, margin: "16px 0 8px" }}>
                Temas de consulta técnica ({n(t.cases)})
              </h3>
              <HBars data={data.distributions.caseTopics} color="#2b6cb0" max={6} />
            </Card>
          </div>

          <div className="kit-grid2">
            <Card
              title="Calidad de los datos"
              sub="Lo que falta completar; entre menos, mejor análisis."
            >
              <div style={{ display: "grid", gap: 8 }}>
                {data.quality.map((q) => (
                  <div
                    key={q.label}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 12,
                      fontSize: 14,
                    }}
                  >
                    <span>{q.label}</span>
                    <b style={{ color: q.value > 0 ? "#c0453a" : "#1f7a4d" }}>{n(q.value)}</b>
                  </div>
                ))}
              </div>
            </Card>
            <Card title="Consentimientos y privacidad" sub="Ley 1581 de 2012">
              <div style={{ display: "grid", gap: 8, fontSize: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Aceptan el análisis sectorial</span>
                  <b>
                    {n(t.consentSector)} de {n(t.consentTotal)} (
                    {pct(t.consentSector, t.consentTotal)})
                  </b>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Aceptan compartir con el técnico</span>
                  <b>
                    {n(t.consentShare)} de {n(t.consentTotal)} (
                    {pct(t.consentShare, t.consentTotal)})
                  </b>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Solicitudes de datos abiertas</span>
                  <b style={{ color: t.dataRequestsOpen ? "#c0453a" : "#1f7a4d" }}>
                    {n(t.dataRequestsOpen)}
                  </b>
                </div>
              </div>
            </Card>
          </div>

          <Tabs
            value={tab}
            onChange={(k) => setTab(k as Tab)}
            tabs={[
              { key: "ganaderias", label: "Ganaderías", badge: data.organizations.length },
              { key: "usuarios", label: "Usuarios", badge: data.users.length },
              { key: "fincas", label: "Fincas", badge: data.farms.length },
              { key: "actividad", label: "Actividad" },
              { key: "solicitudes", label: "Solicitudes de datos", badge: data.requests.length },
            ]}
          />

          {tab === "ganaderias" && (
            <Card
              title="Ganaderías"
              sub="Pulse una fila para ver su detalle. «Salud» mide qué tan configurada y usada está (0–100)."
              wide
            >
              <DataTable
                rows={data.organizations}
                search={(o) =>
                  `${o.name} ${o.department ?? ""} ${o.municipality ?? ""} ${o.kind ?? ""}`
                }
                placeholder="Buscar ganadería, departamento o municipio"
                onRow={(o) => setOrgId(o.id)}
                toolbar={
                  <CsvButton
                    name="ganaderias"
                    head={[
                      "Ganadería",
                      "Muestra",
                      "Tipo",
                      "Departamento",
                      "Municipio",
                      "Personas",
                      "Fincas",
                      "Animales",
                      "Hectáreas",
                      "Eventos",
                      "Eventos 30 d",
                      "Preguntas IA 30 d",
                      "Alertas",
                      "Consultas",
                      "Salud",
                      "Creada",
                      "Última actividad",
                    ]}
                    rows={data.organizations.map((o) => [
                      o.name,
                      o.demo ? "sí" : "no",
                      o.kind ?? "",
                      o.department ?? "",
                      o.municipality ?? "",
                      o.members,
                      o.farms,
                      o.animals,
                      o.areaHa,
                      o.events,
                      o.events30,
                      o.aiQuestions30d,
                      o.alerts,
                      o.cases,
                      o.health,
                      o.createdAt ?? "",
                      o.lastActivity ?? "",
                    ])}
                  />
                }
                cols={[
                  {
                    key: "n",
                    label: "Ganadería",
                    render: (o) => (
                      <b>
                        {o.name}
                        {o.demo ? " · muestra" : ""}
                      </b>
                    ),
                    sort: (o) => o.name,
                  },
                  {
                    key: "d",
                    label: "Departamento",
                    render: (o) => o.department ?? "—",
                    sort: (o) => o.department ?? "",
                  },
                  {
                    key: "h",
                    label: "Salud",
                    render: (o) => <Health value={o.health} />,
                    sort: (o) => o.health,
                  },
                  {
                    key: "p",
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
                    key: "ha",
                    label: "Hectáreas",
                    render: (o) => n(o.areaHa),
                    sort: (o) => o.areaHa,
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
                    key: "e30",
                    label: "Eventos 30 d",
                    render: (o) => n(o.events30),
                    sort: (o) => o.events30,
                    align: "right",
                  },
                  {
                    key: "u",
                    label: "Última actividad",
                    render: (o) => hace(o.lastActivity),
                    sort: (o) => o.lastActivity ?? "",
                  },
                ]}
              />
            </Card>
          )}

          {tab === "usuarios" && (
            <Card title="Usuarios" sub="Todas las cuentas registradas." wide>
              <DataTable
                rows={data.users}
                search={(u) =>
                  `${u.name} ${u.email} ${u.jobRole ?? ""} ${u.organizations.map((o) => o.name).join(" ")}`
                }
                placeholder="Buscar por nombre, correo, cargo o ganadería"
                toolbar={
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        setSel(
                          new Set(
                            data.users.filter((u) => u.demo && !protectedUser(u)).map((u) => u.id),
                          ),
                        )
                      }
                    >
                      Elegir los de muestra
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        setSel(
                          new Set(
                            data.users
                              .filter((u) => !u.lastLogin && !protectedUser(u))
                              .map((u) => u.id),
                          ),
                        )
                      }
                    >
                      Elegir los que nunca ingresaron
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        setSel(
                          new Set(data.users.filter((u) => !protectedUser(u)).map((u) => u.id)),
                        )
                      }
                    >
                      Elegir todos
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={sel.size === 0}
                      onClick={() => setSel(new Set())}
                    >
                      Quitar selección
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ background: "#c0453a" }}
                      disabled={sel.size === 0}
                      onClick={() => setConfirming(true)}
                    >
                      Borrar elegidos ({sel.size})
                    </button>
                    <CsvButton
                      name="usuarios"
                      head={[
                        "Nombre",
                        "Correo",
                        "Celular",
                        "Cargo",
                        "Años de experiencia",
                        "Muestra",
                        "Ganadería (rol)",
                        "Estado",
                        "Registro",
                        "Último ingreso",
                        "Sesiones",
                        "Eventos registrados",
                      ]}
                      rows={data.users.map((u) => [
                        u.name,
                        u.email,
                        u.phone ?? "",
                        u.jobRole ?? "",
                        u.experienceYears ?? "",
                        u.demo ? "sí" : "no",
                        u.organizations
                          .map((o) => `${o.name} (${ROLE[o.role] ?? o.role})`)
                          .join(" | "),
                        u.disabled
                          ? "Desactivado"
                          : u.onboardingPending
                            ? "Sin terminar asistente"
                            : "Activo",
                        u.createdAt ?? "",
                        u.lastLogin ?? "",
                        u.sessions,
                        u.events,
                      ])}
                    />
                  </>
                }
                cols={[
                  {
                    key: "sel",
                    label: "Elegir",
                    render: (u) =>
                      protectedUser(u) ? (
                        <span title="Su propia cuenta está protegida">🔒</span>
                      ) : (
                        <input
                          type="checkbox"
                          aria-label={`Elegir a ${u.name}`}
                          checked={sel.has(u.id)}
                          onChange={() => toggle(u.id)}
                          style={{ width: 20, height: 20 }}
                        />
                      ),
                  },
                  {
                    key: "n",
                    label: "Nombre",
                    render: (u) => <b>{u.name}</b>,
                    sort: (u) => u.name,
                  },
                  { key: "e", label: "Correo", render: (u) => u.email, sort: (u) => u.email },
                  { key: "c", label: "Cargo", render: (u) => u.jobRole ?? "—" },
                  {
                    key: "o",
                    label: "Ganadería (rol)",
                    render: (u) =>
                      u.organizations
                        .map((o) => `${o.name} (${ROLE[o.role] ?? o.role})`)
                        .join(", ") || "—",
                  },
                  {
                    key: "s",
                    label: "Estado",
                    render: (u) =>
                      u.disabled ? "Desactivado" : u.onboardingPending ? "Sin terminar" : "Activo",
                  },
                  {
                    key: "ev",
                    label: "Eventos",
                    render: (u) => n(u.events),
                    sort: (u) => u.events,
                    align: "right",
                  },
                  {
                    key: "se",
                    label: "Sesiones",
                    render: (u) => n(u.sessions),
                    sort: (u) => u.sessions,
                    align: "right",
                  },
                  {
                    key: "r",
                    label: "Registro",
                    render: (u) => fecha(u.createdAt),
                    sort: (u) => u.createdAt ?? "",
                  },
                  {
                    key: "l",
                    label: "Último ingreso",
                    render: (u) => hace(u.lastLogin),
                    sort: (u) => u.lastLogin ?? "",
                  },
                ]}
              />
            </Card>
          )}

          {tab === "fincas" && (
            <Card title="Fincas" sub="Carga animal = animales por hectárea de ganadería." wide>
              <DataTable
                rows={data.farms}
                search={(f) => `${f.name} ${f.organization} ${f.location ?? ""} ${f.focus ?? ""}`}
                toolbar={
                  <CsvButton
                    name="fincas"
                    head={[
                      "Finca",
                      "Ganadería",
                      "Ubicación",
                      "Enfoque",
                      "Sistema",
                      "Área total (ha)",
                      "Área ganadería (ha)",
                      "Animales",
                      "Carga (animales/ha)",
                      "Latitud",
                      "Longitud",
                      "Creada",
                    ]}
                    rows={data.farms.map((f) => [
                      f.name,
                      f.organization,
                      f.location ?? "",
                      f.focus ?? "",
                      f.system ?? "",
                      f.areaHa ?? "",
                      f.livestockHa ?? "",
                      f.animals,
                      f.stockingRate ?? "",
                      f.lat ?? "",
                      f.lon ?? "",
                      f.createdAt ?? "",
                    ])}
                  />
                }
                cols={[
                  { key: "n", label: "Finca", render: (f) => <b>{f.name}</b>, sort: (f) => f.name },
                  {
                    key: "o",
                    label: "Ganadería",
                    render: (f) => f.organization,
                    sort: (f) => f.organization,
                  },
                  { key: "l", label: "Ubicación", render: (f) => f.location ?? "—" },
                  { key: "fo", label: "Enfoque", render: (f) => f.focus ?? "—" },
                  {
                    key: "ar",
                    label: "Área (ha)",
                    render: (f) => (f.areaHa != null ? n(f.areaHa) : "—"),
                    sort: (f) => f.areaHa ?? 0,
                    align: "right",
                  },
                  {
                    key: "a",
                    label: "Animales",
                    render: (f) => n(f.animals),
                    sort: (f) => f.animals,
                    align: "right",
                  },
                  {
                    key: "ca",
                    label: "Carga (an/ha)",
                    render: (f) => (f.stockingRate != null ? f.stockingRate : "—"),
                    sort: (f) => f.stockingRate ?? 0,
                    align: "right",
                  },
                  { key: "m", label: "En mapa", render: (f) => (f.lat != null ? "Sí" : "No") },
                ]}
              />
            </Card>
          )}

          {tab === "actividad" && (
            <Card
              title="Actividad reciente"
              sub="Últimas acciones de la auditoría, de todas las ganaderías."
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
            </Card>
          )}

          {tab === "solicitudes" && (
            <Card
              title="Solicitudes de datos personales"
              sub="Consulta, rectificación o supresión (Ley 1581)."
              wide
            >
              {data.requests.length === 0 ? (
                <Empty text="No hay solicitudes." />
              ) : (
                <DataTable
                  rows={data.requests}
                  cols={[
                    {
                      key: "t",
                      label: "Cuándo",
                      render: (r) => fecha(r.at),
                      sort: (r) => r.at ?? "",
                    },
                    { key: "u", label: "Usuario", render: (r) => r.user },
                    { key: "k", label: "Tipo", render: (r) => r.kind },
                    { key: "s", label: "Estado", render: (r) => r.status },
                  ]}
                />
              )}
            </Card>
          )}

          {org && (
            <Card
              title={`Detalle · ${org.name}`}
              sub={`${org.kind ?? "Ganadería"}${org.department ? ` · ${org.department}` : ""}${org.municipality ? `, ${org.municipality}` : ""} · creada ${fecha(org.createdAt)}`}
              wide
            >
              <div className="kit-stats tight">
                <Stat label="Salud" value={org.health} meta="0–100" />
                <Stat
                  label="Animales"
                  value={n(org.animals)}
                  meta={`${org.farms} fincas · ${n(org.areaHa)} ha`}
                  tone="violeta"
                />
                <Stat
                  label="Eventos"
                  value={n(org.events)}
                  meta={`${n(org.events30)} en 30 d · ${n(org.events7)} en 7 d`}
                  tone="ambar"
                />
                <Stat
                  label="Asistente IA (30 d)"
                  value={n(org.aiQuestions30d)}
                  meta={`${org.alerts} alertas · ${org.cases} consultas`}
                  tone="azul"
                />
              </div>
              <h3 style={{ fontSize: 14 }}>Personas</h3>
              <DataTable
                rows={data.users.filter((u) => u.organizations.some((o) => o.id === org.id))}
                cols={[
                  { key: "n", label: "Nombre", render: (u) => <b>{u.name}</b> },
                  { key: "e", label: "Correo", render: (u) => u.email },
                  {
                    key: "r",
                    label: "Rol",
                    render: (u) =>
                      ROLE[u.organizations.find((o) => o.id === org.id)?.role ?? ""] ?? "—",
                  },
                  { key: "ev", label: "Eventos", render: (u) => n(u.events), align: "right" },
                  { key: "l", label: "Último ingreso", render: (u) => hace(u.lastLogin) },
                ]}
              />
              <h3 style={{ fontSize: 14 }}>Fincas</h3>
              <DataTable
                rows={data.farms.filter((f) => f.organizationId === org.id)}
                cols={[
                  { key: "n", label: "Finca", render: (f) => <b>{f.name}</b> },
                  { key: "l", label: "Ubicación", render: (f) => f.location ?? "—" },
                  { key: "a", label: "Animales", render: (f) => n(f.animals), align: "right" },
                  {
                    key: "ar",
                    label: "Área (ha)",
                    render: (f) => (f.areaHa != null ? n(f.areaHa) : "—"),
                    align: "right",
                  },
                  {
                    key: "c",
                    label: "Carga (an/ha)",
                    render: (f) => f.stockingRate ?? "—",
                    align: "right",
                  },
                ]}
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ marginTop: 12 }}
                onClick={() => setOrgId(null)}
              >
                Cerrar detalle
              </button>
            </Card>
          )}
        </>
      )}

      {deleteMsg && (
        <output className="login-alert" style={{ marginTop: 12, display: "block" }}>
          {deleteMsg}
        </output>
      )}

      {confirming && data && (
        <dialog
          open
          aria-labelledby="del-title"
          style={{
            position: "fixed",
            inset: 0,
            width: "100%",
            height: "100%",
            maxWidth: "none",
            maxHeight: "none",
            margin: 0,
            border: "none",
            background: "rgb(5 16 11 / 0.55)",
            display: "grid",
            placeItems: "center",
            padding: 16,
            zIndex: 50,
          }}
        >
          <div
            className="card"
            style={{ maxWidth: 520, width: "100%", padding: 20, display: "grid", gap: 12 }}
          >
            <h2 id="del-title" style={{ margin: 0, color: "#c0453a" }}>
              Borrar {sel.size} {sel.size === 1 ? "usuario" : "usuarios"}
            </h2>
            <p style={{ margin: 0 }}>
              Se borra la cuenta y, si es la única persona de su ganadería,{" "}
              <b>toda la ganadería con sus fincas, animales y eventos</b>. Si tiene datos en una
              ganadería compartida, la cuenta queda anonimizada y esos datos se conservan.{" "}
              <b>Esto no se puede deshacer.</b>
            </p>
            <ul
              style={{ margin: 0, paddingLeft: 18, maxHeight: 140, overflow: "auto", fontSize: 13 }}
            >
              {data.users
                .filter((u) => sel.has(u.id))
                .map((u) => (
                  <li key={u.id}>
                    {u.name} · {u.email}
                  </li>
                ))}
            </ul>
            <label className="field">
              <span className="field-label">Escriba BORRAR para confirmar</span>
              <span className="field-box">
                <input
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  autoCapitalize="characters"
                  placeholder="BORRAR"
                />
              </span>
            </label>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setConfirming(false);
                  setWord("");
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ background: "#c0453a" }}
                disabled={word !== "BORRAR" || deleting}
                onClick={() => void runDelete()}
              >
                {deleting ? "Borrando…" : "Borrar definitivamente"}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </main>
  );
}
