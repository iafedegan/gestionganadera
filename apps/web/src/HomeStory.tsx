import {
  ArrowDownRight,
  ArrowUpRight,
  Baby,
  Banknote,
  Bell,
  Check,
  Droplet,
  LayoutGrid,
  Milk,
  PawPrint,
  Plus,
  Sparkles,
  Stethoscope,
  TrendingUp,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { type AlertItem, AlertsSheet } from "./Alerts";
import { type DashState, DashTile } from "./DashTile";
import {
  AssistantWidget,
  ForecastWidget,
  ProjectionWidget,
  ShortcutWidget,
  WidgetGallery,
  WidgetGrid,
  useHomeLayout,
} from "./HomeWidgets";
import { CountUp } from "./components";
import { moneyM } from "./kit";
import { num } from "./labels";
import { type HomeStats, sparkPath } from "./lib/homeStats";
import { type PlacedWidget, type WidgetKind, cells } from "./lib/homeWidgets";
import type { ModuleKey } from "./modules";
import { haptic } from "./native";

/**
 * Inicio del propietario: un tablero pequeño que explica de un vistazo cómo va la finca.
 * Una barra de estado general (cuántas cosas van bien y cuántas piden revisión) y widgets que
 * cada usuario escoge, ordena y agranda como en el iPhone (ver HomeWidgets). De entrada son los
 * seis de siempre: animales, leche, preñeces, plata, clima y avisos.
 */

export type { DashState } from "./DashTile";
export { DashTile } from "./DashTile";

/** Línea de los últimos días con su área sombreada; se dibuja al aparecer. */
function Spark({ values }: { values: number[] }) {
  const id = useId();
  const line = sparkPath(values, 140, 34);
  if (!line) return null;
  return (
    <svg className="dt-spark" viewBox="0 0 140 34" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.28" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="dt-spark-area" d={`${line} L140 34 L0 34 Z`} fill={`url(#${id})`} />
      <path className="dt-spark-line" d={line} pathLength={1} />
    </svg>
  );
}

/** Barra de proporción (una o dos partes). */
function Meter({ parts }: { parts: { pct: number; tone: string }[] }) {
  return (
    <span className="dt-meter" aria-hidden="true">
      {parts.map((p) => (
        <i key={p.tone} className={`m-${p.tone}`} style={{ width: `${Math.max(p.pct, 2)}%` }} />
      ))}
    </span>
  );
}

export interface HomeStoryProps {
  kicker: string;
  dateText: string;
  inv: { total: number; bovino: number; bufalino: number } | null;
  stats: HomeStats | null;
  /** null si el rol no ve la economía. */
  money: { count: number; balance: number } | null;
  alerts: AlertItem[];
  onModule(m: ModuleKey): void;
  /** Recuadro del clima (FarmIntel en modo recuadro). */
  weather: ReactNode;
  /** Semáforo del clima de hoy, para contarlo en el resumen. */
  weatherState: DashState;
  onAsk(): void;
  /** Abre la proyección (lo que viene); se omite si el rol no la ve. */
  onProjection?(): void;
  /** Qué módulos ve el rol (para los widgets que se pueden poner). */
  canSee(m: ModuleKey): boolean;
  /** Dónde se guarda el Inicio de este usuario en esta ganadería. */
  layoutKey: string;
}

const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;

export function HomeStory(p: HomeStoryProps) {
  const [sheet, setSheet] = useState(false);
  const [layout, setLayout] = useHomeLayout(p.layoutKey, p.canSee);
  const [editing, setEditing] = useState(false);
  const [gallery, setGallery] = useState(false);

  const ordered = [
    ...p.alerts.filter((a) => a.tone === "error"),
    ...p.alerts.filter((a) => a.tone === "warn"),
    ...p.alerts.filter((a) => a.tone === "info"),
  ];
  const s = p.stats;
  const inv = p.inv;
  const top = ordered[0];
  const trend = s?.milkTrend ?? null;
  const milkDown = trend != null && trend < -10;
  const has = (...k: WidgetKind[]) => layout.widgets.some((w) => k.includes(w.kind));

  const milkState: DashState = !s || s.milk7 === 0 ? "none" : milkDown ? "warn" : "ok";
  const pregState: DashState = !s?.hasRepro ? "none" : s.toPalpate > 0 ? "warn" : "ok";
  const moneyState: DashState =
    !p.money || p.money.count === 0 ? "none" : p.money.balance >= 0 ? "ok" : "warn";
  const alertState: DashState =
    ordered.length === 0 ? "ok" : ordered.some((a) => a.tone === "error") ? "bad" : "warn";
  const weatherState = has("clima") ? p.weatherState : "none";
  // El resumen cuenta lo que se ve en los widgets puestos.
  const states = [
    has("leche", "leche-hoy") ? milkState : "none",
    has("prenadas", "palpar") ? pregState : "none",
    has("plata") ? moneyState : "none",
    weatherState,
    has("avisos") ? alertState : "none",
  ].filter((x) => x !== "none");
  const ok = states.filter((x) => x === "ok").length;
  const warn = states.filter((x) => x === "warn").length;
  const bad = states.filter((x) => x === "bad").length;

  const emptyHerd = inv !== null && inv.total === 0;
  const title = editing
    ? "Editar Inicio"
    : emptyHerd
      ? "Empecemos con su finca"
      : alertState === "bad"
        ? "Hay un aviso urgente por resolver"
        : weatherState === "bad"
          ? "Calor extremo hoy: cuide al ganado"
          : warn > 0
            ? "Su finca va bien, con algo por mirar"
            : "Su finca va muy bien";

  const pregPct = s?.hasRepro && s.females > 0 ? Math.round((s.pregnant / s.females) * 100) : 0;
  const bovPct = inv && inv.total > 0 ? Math.round((inv.bovino / inv.total) * 100) : 0;
  const today = s?.milkDaily.at(-1) ?? 0;
  const yesterday = s?.milkDaily.at(-2) ?? 0;
  const showHealth = layout.health && states.length > 0 && !editing;
  const scroll = cells(layout) > 6;

  const render = (w: PlacedWidget): ReactNode => {
    switch (w.kind) {
      case "animales":
        return (
          <DashTile
            icon={PawPrint}
            tone="verde"
            label="Animales"
            value={inv ? <CountUp value={inv.total} /> : "…"}
            loading={!inv}
            viz={
              inv && inv.total > 0 && inv.bufalino > 0 && inv.bovino > 0 ? (
                <Meter
                  parts={[
                    { pct: bovPct, tone: "verde" },
                    { pct: 100 - bovPct, tone: "oro" },
                  ]}
                />
              ) : undefined
            }
            note={
              !inv
                ? "Contando…"
                : inv.total === 0
                  ? "Registre el primero"
                  : inv.bovino > 0 && inv.bufalino > 0
                    ? `${plural(inv.bovino, "bovino", "bovinos")} y ${plural(inv.bufalino, "búfalo", "búfalos")}`
                    : inv.bufalino > 0
                      ? "Todos búfalos"
                      : "Todos bovinos"
            }
            state="none"
            onClick={() => p.onModule("animales")}
          />
        );
      case "leche":
        return (
          <DashTile
            icon={Milk}
            tone="azul"
            label="Leche, 7 días"
            value={
              s && s.milk7 > 0 ? (
                <>
                  <CountUp value={Math.round(s.milk7)} /> L
                </>
              ) : (
                "0 L"
              )
            }
            loading={!s}
            viz={s && s.milk7 > 0 ? <Spark values={s.milkDaily} /> : undefined}
            note={
              !s || s.milk7 === 0
                ? "Sin ordeños esta semana"
                : trend == null || Math.abs(trend) <= 2
                  ? "Igual que la semana pasada"
                  : trend > 0
                    ? `Subió ${trend} % esta semana`
                    : `Bajó ${Math.abs(trend)} % esta semana`
            }
            extra={
              w.size !== "s" && s && s.milk7 > 0 ? (
                <ul className="dt-list">
                  <li>
                    <span>Hoy</span>
                    <small>{num(Math.round(today))} L</small>
                  </li>
                  <li>
                    <span>Promedio por día</span>
                    <small>{num(Math.round(s.milk7 / 7))} L</small>
                  </li>
                  <li>
                    <span>Semana pasada</span>
                    <small>{num(Math.round(s.milkPrev7))} L</small>
                  </li>
                </ul>
              ) : undefined
            }
            state={milkState}
            onClick={() => p.onModule("produccion")}
          />
        );
      case "leche-hoy": {
        const diff = yesterday > 0 ? Math.round(((today - yesterday) / yesterday) * 100) : null;
        return (
          <DashTile
            icon={Droplet}
            tone="azul"
            label="Leche de hoy"
            value={`${num(Math.round(today))} L`}
            loading={!s}
            note={
              today === 0
                ? "Aún sin ordeños hoy"
                : diff === null
                  ? "Sin ordeño ayer para comparar"
                  : Math.abs(diff) <= 2
                    ? "Igual que ayer"
                    : diff > 0
                      ? `${diff} % más que ayer`
                      : `${Math.abs(diff)} % menos que ayer`
            }
            state={today === 0 ? "none" : diff !== null && diff < -10 ? "warn" : "ok"}
            onClick={() => p.onModule("produccion")}
          />
        );
      }
      case "prenadas":
        return (
          <DashTile
            icon={Baby}
            tone="ambar"
            label="Preñadas"
            value={s?.hasRepro ? <CountUp value={s.pregnant} /> : "0"}
            loading={!s}
            viz={
              s?.hasRepro ? (
                <span className="dt-meter-row">
                  <Meter parts={[{ pct: pregPct, tone: "ambar" }]} />
                  <small>{pregPct} %</small>
                </span>
              ) : undefined
            }
            note={
              !s?.hasRepro
                ? "Sin servicios anotados"
                : s.toPalpate > 0
                  ? `${plural(s.toPalpate, "espera", "esperan")} palpación`
                  : `De ${plural(s.females, "hembra", "hembras")}`
            }
            state={pregState}
            onClick={() => p.onModule("reproduccion")}
          />
        );
      case "palpar":
        return (
          <DashTile
            icon={Stethoscope}
            tone="ambar"
            label="Por palpar"
            value={s ? <CountUp value={s.toPalpate} /> : "…"}
            loading={!s}
            note={
              !s?.hasRepro
                ? "Sin servicios anotados"
                : s.toPalpate > 0
                  ? "Servidas hace más de 35 días"
                  : "Ninguna pendiente"
            }
            state={!s?.hasRepro ? "none" : s.toPalpate > 0 ? "warn" : "ok"}
            onClick={() => p.onModule("reproduccion")}
          />
        );
      case "plata":
        if (!p.money) return null;
        return (
          <DashTile
            icon={Banknote}
            tone="violeta"
            label="Plata del mes"
            value={
              p.money.count === 0 ? (
                "$ 0"
              ) : (
                <span className="dt-money">
                  {p.money.balance >= 0 ? (
                    <ArrowUpRight size={22} aria-hidden="true" className="up" />
                  ) : (
                    <ArrowDownRight size={22} aria-hidden="true" className="down" />
                  )}
                  {moneyM(Math.abs(p.money.balance))}
                </span>
              )
            }
            note={
              p.money.count === 0
                ? "Sin gastos ni ventas"
                : p.money.balance >= 0
                  ? "Va ganando este mes"
                  : "Va perdiendo este mes"
            }
            state={moneyState}
            onClick={() => p.onModule("economia")}
          />
        );
      case "clima":
        return p.weather;
      case "avisos":
        return (
          <DashTile
            icon={Bell}
            tone="rojo"
            label="Avisos"
            value={<CountUp value={ordered.length} />}
            note={top ? top.title : "Todo en orden"}
            extra={
              w.size !== "s" && ordered.length > 1 ? (
                <ul className="dt-list">
                  {ordered.slice(1, w.size === "l" ? 6 : 3).map((a) => (
                    <li key={a.title} className={a.tone === "error" ? "dl-rojo" : "dl-ambar"}>
                      <span>{a.title}</span>
                    </li>
                  ))}
                </ul>
              ) : undefined
            }
            state={alertState}
            onClick={() => (ordered.length ? setSheet(true) : undefined)}
          />
        );
      case "proyeccion":
        return <ProjectionWidget size={w.size} onOpen={() => p.onModule("proyeccion")} />;
      case "pronostico":
        return <ForecastWidget size={w.size} onOpen={() => p.onModule("proyeccion")} />;
      case "asistente":
        return <AssistantWidget size={w.size} onAsk={p.onAsk} />;
      case "atajo":
        return w.module ? (
          <ShortcutWidget module={w.module} onOpen={() => p.onModule(w.module as ModuleKey)} />
        ) : null;
    }
  };

  return (
    <section
      className={`page page-home page-dash${scroll ? " dash-scroll" : ""}${showHealth ? "" : " dash-nohealth"}${editing ? " dash-editing" : ""}`}
    >
      <header className="dash-head">
        <div className="dash-titles">
          <p className="dash-kicker">{p.kicker}</p>
          <h1>{title}</h1>
          <p className="dash-date">
            {editing ? "Arrastre para ordenar · − para quitar · ⤢ cambia el tamaño" : p.dateText}
          </p>
        </div>
        <div className="dash-actions">
          {!editing && p.onProjection && (
            <button
              type="button"
              className="dash-ask dash-proj"
              aria-label="Ver lo que viene"
              onClick={() => {
                haptic(8);
                p.onProjection?.();
              }}
            >
              <TrendingUp size={20} aria-hidden="true" />
              <span className="da-text">Lo que viene</span>
            </button>
          )}
          {!editing && (
            <button
              type="button"
              className="dash-ask"
              aria-label="Preguntarle a su finca"
              onClick={() => {
                haptic(8);
                p.onAsk();
              }}
            >
              <Sparkles size={20} aria-hidden="true" />
              <span className="da-text">Preguntar</span>
            </button>
          )}
          <div className="dash-tools">
            {editing ? (
              <>
                <button
                  type="button"
                  className="dash-tool"
                  aria-label="Agregar widgets"
                  onClick={() => {
                    haptic(8);
                    setGallery(true);
                  }}
                >
                  <Plus size={18} aria-hidden="true" />
                  <span className="dt-txt">Agregar</span>
                </button>
                <button
                  type="button"
                  className="dash-tool primary"
                  onClick={() => {
                    haptic(8);
                    setEditing(false);
                  }}
                >
                  <Check size={18} aria-hidden="true" />
                  Listo
                </button>
              </>
            ) : (
              <button
                type="button"
                className="dash-tool"
                aria-label="Editar el Inicio: agregar, quitar y ordenar widgets"
                onClick={() => {
                  haptic(8);
                  setEditing(true);
                }}
              >
                <LayoutGrid size={18} aria-hidden="true" />
                Editar
              </button>
            )}
          </div>
        </div>
      </header>

      {showHealth && (
        <div className="dash-health">
          <span className="dh-bar" aria-hidden="true">
            {ok > 0 && <i className="h-ok" style={{ flexGrow: ok }} />}
            {warn > 0 && <i className="h-warn" style={{ flexGrow: warn }} />}
            {bad > 0 && <i className="h-bad" style={{ flexGrow: bad }} />}
          </span>
          <p className="dh-text">
            <span className="dh-chip c-ok">
              <b>{ok}</b> van bien
            </span>
            {warn > 0 && (
              <span className="dh-chip c-warn">
                <b>{warn}</b> por revisar
              </span>
            )}
            {bad > 0 && (
              <span className="dh-chip c-bad">
                <b>{bad}</b> {bad === 1 ? "urgente" : "urgentes"}
              </span>
            )}
          </p>
        </div>
      )}

      <WidgetGrid
        layout={layout}
        onChange={setLayout}
        editing={editing}
        onEdit={setEditing}
        render={render}
        onAdd={() => {
          setEditing(true);
          setGallery(true);
        }}
      />

      {gallery && (
        <WidgetGallery
          layout={layout}
          canSee={p.canSee}
          onChange={setLayout}
          onClose={() => setGallery(false)}
        />
      )}
      {sheet && <AlertsSheet alerts={ordered} onClose={() => setSheet(false)} />}
    </section>
  );
}
