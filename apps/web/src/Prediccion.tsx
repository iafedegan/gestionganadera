import { CloudRain, Droplets, Scale, ThermometerSun, TrendingDown, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AnimalTag } from "./AnimalPeek";
import {
  BirthsPanel,
  CalendarStats,
  MilkProjectionPanel,
  MilkProjectionStat,
  PartosStat,
  ProjectionMethod,
  UpcomingPanel,
  useProjection,
} from "./Proyeccion";
import { useActiveFarm, useFarms } from "./animals";
import { PageHead } from "./components";
import { PARAMS } from "./herd";
import { useHerdData } from "./herdData";
import {
  type AlertItem,
  Alerts,
  Badge,
  type Col,
  DataTable,
  Panel,
  ScrubTip,
  Stat,
  Tabs,
  type Tone,
  fmtDate,
  num,
} from "./kit";
import { todayLocal } from "./labels";
import { getClimateSeries } from "./lib/farmIntel";
import {
  type Analysis,
  type ClimateDay,
  type CowMilk,
  type GrowthAnimal,
  type OpenFemale,
  THI_MILK,
  THI_REPRO,
  analyze,
  daysToTarget,
} from "./lib/predict";
import { useScrub } from "./lib/useScrub";
import { useApp } from "./state";

type Tab = "resumen" | "leche" | "reproduccion" | "crecimiento" | "clima" | "metodo";

const L = (v: number) => `${num(v, 0)} L`;
const pct = (v: number) => `${num(v * 100, 0)} %`;

/** Gráfico de la leche del hato: lo registrado y lo pronosticado, con su banda del 80 %. */
function ForecastChart({ series }: { series: Analysis["milk"]["herd"]["series"] }) {
  const W = 640;
  const H = 220;
  const P = { l: 44, r: 10, t: 12, b: 26 };
  const n = series.length;
  const step = (W - P.l - P.r) / Math.max(1, n - 1);
  const scrub = useScrub(n, (fx) => (fx * W - P.l) / step);
  if (n < 2) return null;
  const max = Math.max(...series.map((s) => Math.max(s.high, s.observed ?? 0))) * 1.08 || 1;
  const x = (i: number) => P.l + i * step;
  const y = (v: number) => H - P.b - (v / max) * (H - P.t - P.b);
  const firstF = series.findIndex((s) => s.observed === null);
  const obs = series
    .map((s, i) => (s.observed === null ? null : `${x(i)},${y(s.observed)}`))
    .filter(Boolean);
  const fc = series.map((s, i) => ({ i, s })).filter(({ s }) => s.observed === null);
  const band =
    fc.length > 1
      ? `M${fc.map(({ i, s }) => `${x(i)},${y(s.high)}`).join("L")}L${[...fc]
          .reverse()
          .map(({ i, s }) => `${x(i)},${y(s.low)}`)
          .join("L")}Z`
      : "";
  const ticks = [0, 0.5, 1].map((f) => Math.round((max * f) / 10) * 10);
  const at = scrub.index;
  const cur = at !== null ? series[at] : undefined;
  const L = (v: number) => `${num(Math.round(v), 0)} L`;
  return (
    <div className="kit-chart scrub" ref={scrub.ref}>
      <svg
        className="pd-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Leche diaria del hato: registrada y pronosticada con su rango probable. Deslice o use las flechas para ver cada día."
        {...scrub.bind}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} className="pd-grid" />
            <text x={P.l - 6} y={y(t) + 4} textAnchor="end" className="pd-tick">
              {num(t, 0)}
            </text>
          </g>
        ))}
        {firstF > 0 && (
          <line x1={x(firstF)} x2={x(firstF)} y1={P.t} y2={H - P.b} className="pd-today" />
        )}
        {band && <path d={band} className="pd-band" />}
        {fc.length > 1 && (
          <polyline
            points={fc.map(({ i, s }) => `${x(i)},${y(s.expected)}`).join(" ")}
            className="pd-fc"
          />
        )}
        {obs.length > 1 && <polyline points={obs.join(" ")} className="pd-obs" />}
        {cur && at !== null && (
          <>
            <line x1={x(at)} x2={x(at)} y1={P.t} y2={H - P.b} className="scrub-guide" />
            <circle
              cx={x(at)}
              cy={y(cur.observed ?? cur.expected)}
              r="6"
              className={cur.observed === null ? "scrub-dot fc" : "scrub-dot"}
            />
          </>
        )}
        <text x={P.l} y={H - 6} className="pd-tick">
          {fmtDate(series[0]?.date ?? "")}
        </text>
        {firstF > 0 && (
          <text x={x(firstF)} y={H - 6} textAnchor="middle" className="pd-tick">
            Hoy
          </text>
        )}
        <text x={W - P.r} y={H - 6} textAnchor="end" className="pd-tick">
          {fmtDate(series.at(-1)?.date ?? "")}
        </text>
      </svg>
      {cur && at !== null && (
        <ScrubTip
          fx={x(at) / W}
          title={fmtDate(cur.date)}
          rows={
            cur.observed !== null
              ? [{ label: "Registrado", value: L(cur.observed), color: "#0f6bc4" }]
              : [
                  { label: "Esperado", value: L(cur.expected), color: "#0f6bc4" },
                  { label: "Rango 80 %", value: `${L(cur.low)} a ${L(cur.high)}` },
                ]
          }
        />
      )}
    </div>
  );
}

function ThiStrip({ days }: { days: ClimateDay[] }) {
  if (days.length === 0)
    return <p className="hint">Sin pronóstico: ubique la finca en el mapa y conéctese.</p>;
  return (
    <ul className="pd-thi">
      {days.map((d) => {
        const tone = d.thi >= THI_MILK ? "rojo" : d.thi >= 68 ? "ambar" : "verde";
        return (
          <li key={d.date} className={`t-${tone}`}>
            <small>{fmtDate(d.date).replace(/ de \d+$/, "")}</small>
            <b>{num(d.thi, 0)}</b>
            <span>
              <CloudRain size={12} aria-hidden="true" /> {num(d.rain, 0)} mm
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const SOURCES = [
  {
    t: "Wood, P. D. P. (1967). Algebraic model of the lactation curve in cattle. Nature 216, 164–165.",
    u: "https://doi.org/10.1038/216164a0",
  },
  {
    t: "Ravagnolo, O. y Misztal, I. (2000). Genetic component of heat stress in dairy cattle. Journal of Dairy Science 83, 2126–2130.",
    u: "https://doi.org/10.3168/jds.S0022-0302(00)75095-8",
  },
  {
    t: "Schüller, L. K., Burfeind, O. y Heuwieser, W. (2014). Impact of heat stress on conception rate of dairy cows in the moderate climate. Theriogenology 81, 1050–1057.",
    u: "https://doi.org/10.1016/j.theriogenology.2014.01.029",
  },
  {
    t: "Clima diario: Open-Meteo (archivo histórico y pronóstico de 16 días).",
    u: "https://open-meteo.com/",
  },
];

type Herd = ReturnType<typeof useHerdData>;

/**
 * Modelos de la finca con el clima de su ubicación. Lo usan la pantalla de Proyección y el widget
 * del Inicio, para que las dos muestren la misma cifra.
 */
export function useAnalysis(herd: Herd) {
  const { online } = useApp();
  const farms = useFarms();
  const active = useActiveFarm();
  const [climate, setClimate] = useState<ClimateDay[]>([]);
  const [climateState, setClimateState] = useState<"cargando" | "listo" | "sin-ubicacion">(
    "cargando",
  );
  const today = todayLocal();

  const farm =
    farms.find((f) => f.id === active && f.latitude != null && f.longitude != null) ??
    farms.find((f) => f.latitude != null && f.longitude != null);
  const lat = farm?.latitude ?? null;
  const lon = farm?.longitude ?? null;
  const firstDate = useMemo(
    () => herd.events.reduce((m, e) => (e.occurredOn < m ? e.occurredOn : m), today),
    [herd.events, today],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: al volver la señal se actualiza el clima
  useEffect(() => {
    if (lat === null || lon === null) {
      setClimateState("sin-ubicacion");
      return;
    }
    let alive = true;
    void getClimateSeries(lat, lon, firstDate, today).then((c) => {
      if (!alive) return;
      setClimate(c);
      setClimateState("listo");
    });
    return () => {
      alive = false;
    };
  }, [lat, lon, firstDate, today, online]);

  const a = useMemo<Analysis | null>(() => {
    if (!herd.real) return null;
    return analyze({
      today,
      animals: herd.animals.map((x) => ({
        tag: x.tag,
        species: x.species,
        sex: x.sex,
        category: x.cat,
        ageDays: x.born > 0 ? x.born : null,
      })),
      events: herd.events.map((e) => ({
        tag: e.tag,
        type: e.type,
        date: e.occurredOn,
        data: e.data as Record<string, unknown>,
      })),
      climate,
      rules: {
        bovino: PARAMS.bovino,
        bufalino: PARAMS.bufalino,
      },
      dryOffDays: herd.dryOffDays,
    });
  }, [herd, climate, today]);

  return { a, climateState };
}

/**
 * Proyección: lo que viene en la finca (partos, secados, crías, plata) y los modelos estadísticos
 * con la historia de cada animal y el clima. Una sola pantalla y una sola cifra de leche: la del
 * modelo cuando hay datos propios, la proyección simple con el hato de ejemplo.
 */
export function ProyeccionScreen() {
  const herd = useHerdData();
  const [tab, setTab] = useState<Tab>("resumen");
  const [target, setTarget] = useState(450);
  const today = todayLocal();
  const proj = useProjection(herd);
  const { a, climateState } = useAnalysis(herd);

  const head = (
    <PageHead
      kicker="Proyección"
      icon={<TrendingUp size={30} aria-hidden="true" />}
      title="Lo que viene en la finca"
      lead="Leche, partos, preñez, peso y plata de los próximos meses, con modelos que usan la historia de cada animal y el clima de su finca. Cada cifra dice cómo se calculó y cuánto se equivocó al probarla con sus datos."
    />
  );
  if (!a) {
    // Hato de ejemplo o sin registros propios: lo que viene con la proyección simple.
    return (
      <section className="page page-pred">
        {head}
        <p className="hint proj-demo">
          Con el hato de ejemplo. Al registrar ordeños, servicios, diagnósticos, partos y pesajes se
          activan los modelos de leche, preñez y peso con el clima.
        </p>
        <div className="kit-stats">
          <MilkProjectionStat p={proj.p} />
          <PartosStat p={proj.p} />
          <CalendarStats p={proj.p} />
        </div>
        <div className="kit-grid2">
          <MilkProjectionPanel p={proj.p} />
          <BirthsPanel p={proj.p} />
        </div>
        <UpcomingPanel items={proj.items} />
        <Panel title="Cómo se calcula" wide>
          <ul className="pd-method">
            <ProjectionMethod p={proj.p} milk />
          </ul>
        </Panel>
      </section>
    );
  }

  const m = a.milk;
  const r = a.repro;
  const g = a.growth;
  const anomalies = m.cows.filter((c) => c.anomaly);
  const meanOpen = r.open.length ? r.open.reduce((s, o) => s + o.pToday, 0) / r.open.length : null;
  const growing = g.animals.filter((x) => !x.fromGroup);
  const meanGdp = growing.length ? growing.reduce((s, x) => s + x.gdp, 0) / growing.length : null;

  const alerts: AlertItem[] = [
    ...anomalies.map((c) => ({
      tone: "rojo" as Tone,
      title: `${c.tag} da menos leche de lo esperado`,
      text: `Esperada hoy ${num(c.expectedToday, 1)} L y viene por debajo en los últimos días. Revísela: mastitis, cojera, fiebre o comida.`,
    })),
    ...(a.climate.milkHeatDays > 0
      ? [
          {
            tone: "ambar" as Tone,
            title: `${a.climate.milkHeatDays} días con estrés por calor en el pronóstico`,
            text: `ITH de ${THI_MILK} o más. Se perderían unos ${L(m.heat.litersLost)} en 16 días. Sombra, agua fresca y ordeños en horas frescas.`,
          },
        ]
      : []),
    ...(a.climate.reproHeatDays > 0
      ? [
          {
            tone: "ambar" as Tone,
            title: "El calor baja la preñez",
            text: `Con ITH de ${THI_REPRO} o más en los 21 días antes del servicio la concepción cae. Vigile el celo y la sombra de las vacas por servir.`,
          },
        ]
      : []),
    ...r.open
      .filter((o) => o.pToday >= 0.5 && o.dpp !== null && o.dpp >= 60)
      .slice(0, 3)
      .map((o) => ({
        tone: "verde" as Tone,
        title: `${o.tag}: buena probabilidad si se sirve ahora`,
        text: `${pct(o.pToday)} según el modelo de la finca, con ${o.dpp} días posparto.`,
      })),
  ];

  const cowCols: Col<CowMilk>[] = [
    { key: "t", label: "Vaca", sort: (c) => c.tag, render: (c) => <AnimalTag tag={c.tag} /> },
    {
      key: "d",
      label: "Días en leche",
      align: "right",
      sort: (c) => c.del ?? -1,
      render: (c) => (c.del === null ? "—" : c.del),
    },
    {
      key: "l",
      label: "Últimos 7 días",
      align: "right",
      sort: (c) => c.last7,
      render: (c) => `${num(c.last7, 1)} L/día`,
    },
    {
      key: "n",
      label: "Próximos 30 días",
      align: "right",
      sort: (c) => c.next30,
      render: (c) => (
        <>
          <b>{L(c.next30)}</b>
          <br />
          <small className="hint">
            {num(c.low30, 0)}–{num(c.high30, 0)}
          </small>
        </>
      ),
    },
    {
      key: "s",
      label: "Estado",
      render: (c) =>
        c.anomaly ? (
          <Badge tone="rojo">Por debajo de lo esperado</Badge>
        ) : c.dryOffIn !== null && c.dryOffIn <= 30 ? (
          <Badge tone="ambar">Secar en {c.dryOffIn} días</Badge>
        ) : (
          <Badge tone="verde">Normal</Badge>
        ),
    },
  ];

  const openCols: Col<OpenFemale>[] = [
    {
      key: "t",
      label: "Hembra",
      sort: (o) => o.tag,
      render: (o) => <AnimalTag tag={o.tag} />,
    },
    { key: "c", label: "Categoría", render: (o) => o.category },
    {
      key: "d",
      label: "Días posparto",
      align: "right",
      sort: (o) => o.dpp ?? -1,
      render: (o) => o.dpp ?? "—",
    },
    {
      key: "s",
      label: "Servicios",
      align: "right",
      sort: (o) => o.services,
      render: (o) => o.services,
    },
    {
      key: "p",
      label: "Probabilidad de preñez hoy",
      sort: (o) => o.pToday,
      render: (o) => (
        <span className="pd-prob">
          <span className="pd-bar">
            <i style={{ width: `${Math.round(o.pToday * 100)}%` }} />
          </span>
          <b>{pct(o.pToday)}</b>
          <small className="hint">
            {pct(o.low)}–{pct(o.high)}
          </small>
        </span>
      ),
    },
  ];

  const growCols: Col<GrowthAnimal>[] = [
    {
      key: "t",
      label: "Animal",
      sort: (x) => x.tag,
      render: (x) => <AnimalTag tag={x.tag} />,
    },
    { key: "c", label: "Categoría", sort: (x) => x.category, render: (x) => x.category },
    {
      key: "w",
      label: "Último peso",
      align: "right",
      sort: (x) => x.lastKg,
      render: (x) => (
        <>
          {num(x.lastKg, 0)} kg
          <br />
          <small className="hint">{fmtDate(x.lastDate)}</small>
        </>
      ),
    },
    {
      key: "g",
      label: "Ganancia diaria",
      align: "right",
      sort: (x) => x.gdp,
      render: (x) => (
        <>
          <b>{num(x.gdp * 1000, 0)} g</b> <small className="hint">± {num(x.gdpSe * 1000, 0)}</small>
          {x.fromGroup && (
            <>
              <br />
              <Badge tone="gris">del grupo</Badge>
            </>
          )}
        </>
      ),
    },
    {
      key: "p30",
      label: "En 30 días",
      align: "right",
      sort: (x) => x.in30,
      render: (x) => `${num(x.in30, 0)} kg`,
    },
    {
      key: "p90",
      label: "En 90 días",
      align: "right",
      sort: (x) => x.in90,
      render: (x) => `${num(x.in90, 0)} kg`,
    },
    {
      key: "meta",
      label: `Días a ${num(target, 0)} kg`,
      align: "right",
      sort: (x) => daysToTarget(x, target, today) ?? 99999,
      render: (x) => {
        const d = daysToTarget(x, target, today);
        return d === null ? (
          "—"
        ) : d === 0 ? (
          <Badge tone="verde">Ya llegó</Badge>
        ) : (
          `${num(d, 0)} días`
        );
      },
    },
  ];

  const p = m.params;
  return (
    <section className="page page-pred">
      {head}
      <p className="pd-sources hint">
        {herd.events.length.toLocaleString("es-CO")} registros de la finca ·{" "}
        {climateState === "sin-ubicacion"
          ? "sin ubicación: el clima no entra a los modelos"
          : `${a.climate.historyDays.toLocaleString("es-CO")} días de clima${climateState === "cargando" ? " (cargando…)" : ""}`}
      </p>
      <Tabs
        value={tab}
        onChange={(k) => setTab(k as Tab)}
        tabs={[
          { key: "resumen", label: "Resumen" },
          { key: "leche", label: "Leche" },
          { key: "reproduccion", label: "Reproducción" },
          { key: "crecimiento", label: "Crecimiento" },
          { key: "clima", label: "Clima" },
          { key: "metodo", label: "Cómo funciona" },
        ]}
      />

      {tab === "resumen" && (
        <>
          <div className="kit-stats">
            <Stat
              tone="azul"
              icon={<Droplets size={18} />}
              label="Leche, próximos 30 días"
              value={m.cows.length ? L(m.herd.next30) : "—"}
              meta={
                m.cows.length
                  ? `80 % de probabilidad entre ${L(m.herd.low30)} y ${L(m.herd.high30)}`
                  : "Sin ordeños en las dos últimas semanas"
              }
            />
            <PartosStat p={proj.p} />
            <Stat
              tone={anomalies.length ? "rojo" : "verde"}
              icon={<TrendingDown size={18} />}
              label="Vacas que bajaron"
              value={String(anomalies.length)}
              meta={
                anomalies.length
                  ? anomalies
                      .map((c) => c.tag)
                      .slice(0, 4)
                      .join(", ")
                  : "Ninguna fuera de lo esperado"
              }
            />
            <Stat
              tone="violeta"
              label="Preñez si se sirven hoy"
              value={meanOpen === null ? "—" : pct(meanOpen)}
              meta={`${r.open.length} hembras abiertas · ${r.model ? "modelo de la finca" : "tasa observada"}`}
            />
            <Stat
              tone="ambar"
              icon={<Scale size={18} />}
              label="Ganancia diaria de peso"
              value={meanGdp === null ? "—" : `${num(meanGdp * 1000, 0)} g`}
              meta={`${growing.length} animales con pesajes suficientes`}
            />
            <CalendarStats p={proj.p} />
          </div>
          <Panel title="Lo que dicen los modelos" sub="Con sus datos y el pronóstico del clima">
            <Alerts items={alerts} empty="Nada fuera de lo normal por ahora." />
          </Panel>
          <div className="kit-grid2">
            <BirthsPanel p={proj.p} />
            <UpcomingPanel items={proj.items} />
          </div>
        </>
      )}

      {tab === "leche" && (
        <>
          <Panel
            title="Modelo de lactancia"
            sub="Curva de Wood ajustada a sus vacas, con el efecto del calor"
          >
            {p ? (
              <ul className="pd-facts">
                <li>
                  <span>Forma de la curva</span>
                  <b>
                    {p.kind === "wood"
                      ? `Pico hacia el día ${Math.round(p.b / p.c)} de lactancia`
                      : "Declive (faltan datos del inicio de la lactancia)"}
                  </b>
                </li>
                <li>
                  <span>Persistencia</span>
                  <b>Baja {num(p.c * 100, 2)} % por día después del pico</b>
                </li>
                <li>
                  <span>Calor</span>
                  <b>
                    {num(-p.heat * 100, 1)} % menos leche por cada punto de ITH sobre {THI_MILK}
                    {p.heatEstimated ? " (estimado con sus datos)" : " (valor de referencia)"}
                  </b>
                </li>
                <li>
                  <span>Ajuste</span>
                  <b>
                    {p.nObs.toLocaleString("es-CO")} ordeños de {p.nCows} vacas · explica el{" "}
                    {num(p.r2 * 100, 0)} % de la variación
                  </b>
                </li>
                <li>
                  <span>Prueba</span>
                  <b>
                    {m.backtest
                      ? `Sin ver los últimos ${m.backtest.days} días, erró en promedio ${num(m.backtest.mape, 1)} % en el total diario`
                      : "Aún sin historia suficiente para probarlo (se necesitan más de 6 semanas)"}
                  </b>
                </li>
              </ul>
            ) : (
              <p className="hint">
                Se necesitan al menos 30 ordeños de vacas con fecha de parto registrada. Mientras
                tanto se usa la tendencia de los últimos días.
              </p>
            )}
          </Panel>
          <Panel
            title="Leche del hato"
            sub="Registrada y pronosticada, con su rango probable del 80 %"
            wide
          >
            <ForecastChart series={m.herd.series} />
          </Panel>
          <Panel title="Cada vaca en ordeño" sub="Primero las que bajaron más de lo esperado" wide>
            <DataTable
              cols={cowCols}
              rows={m.cows}
              search={(c) => c.tag}
              placeholder="Buscar vaca"
              empty="Sin vacas en ordeño con registros recientes."
            />
          </Panel>
        </>
      )}

      {tab === "reproduccion" && (
        <>
          <Panel
            title="Modelo de preñez"
            sub="Regresión logística con los servicios de su finca que tienen resultado"
          >
            {r.model ? (
              <>
                <ul className="pd-facts">
                  <li>
                    <span>Servicios usados</span>
                    <b>
                      {r.model.n} · {pct(r.model.rate)} quedaron preñadas
                    </b>
                  </li>
                  {r.model.auc !== null && (
                    <li>
                      <span>Capacidad de ordenar</span>
                      <b>
                        Ordena bien {num(r.model.auc * 10, 1)} de cada 10 pares preñada–vacía
                        (validación cruzada)
                      </b>
                    </li>
                  )}
                  {r.model.brierSkill !== null && (
                    <li>
                      <span>Frente al promedio</span>
                      <b>
                        {r.model.brierSkill > 0
                          ? `Acierta ${num(r.model.brierSkill * 100, 0)} % mejor que usar solo la tasa de la finca`
                          : "No mejora el promedio todavía: faltan datos con más variación"}
                      </b>
                    </li>
                  )}
                </ul>
                <h3 className="pd-sub">Qué pesa en la preñez de su finca</h3>
                <ul className="pd-factors">
                  {r.model.factors.map((f) => (
                    <li key={f.name}>
                      <span>
                        <b>{f.name}</b>
                        <small className="hint">{f.change}</small>
                      </span>
                      <span className={f.oddsRatio >= 1 ? "up" : "down"}>
                        {f.oddsRatio >= 1 ? "×" : "÷"}
                        {num(f.oddsRatio >= 1 ? f.oddsRatio : 1 / f.oddsRatio, 2)}
                      </span>
                      <Badge tone={f.significant ? "verde" : "gris"}>
                        {f.significant ? "Claro" : "No concluyente"}
                      </Badge>
                    </li>
                  ))}
                </ul>
                <p className="hint">
                  «×» multiplica y «÷» divide las probabilidades a favor de preñez. «Claro» quiere
                  decir que el efecto se distingue del azar con 95 % de confianza.
                </p>
              </>
            ) : (
              <p className="hint">
                Se necesitan al menos 40 servicios con resultado (diagnóstico, parto o repetición de
                celo), con preñadas y vacías. Por ahora:{" "}
                {Number.isFinite(r.observed.rate)
                  ? `${pct(r.observed.rate)} de preñez en ${r.observed.n} servicios.`
                  : "sin servicios con resultado."}
              </p>
            )}
          </Panel>
          <Panel
            title="Hembras abiertas"
            sub="Probabilidad de quedar preñada si se insemina hoy, con su rango del 80 %"
            wide
          >
            <DataTable
              cols={openCols}
              rows={r.open}
              search={(o) => o.tag}
              placeholder="Buscar hembra"
              empty="No hay hembras abiertas listas para servir."
            />
          </Panel>
        </>
      )}

      {tab === "crecimiento" && (
        <>
          <Panel
            title="Ganancia de peso"
            sub="Cada animal con sus pesajes; con pocos, se apoya en su grupo"
          >
            <ul className="pd-facts">
              {g.groups.map((x) => (
                <li key={x.key}>
                  <span>{x.key}</span>
                  <b>
                    {num(x.gdp * 1000, 0)} g/día · {x.n} {x.n === 1 ? "animal" : "animales"}
                  </b>
                </li>
              ))}
              <li>
                <span>Lluvia</span>
                <b>
                  {g.rainEffect
                    ? `${g.rainEffect.perMm >= 0 ? "+" : ""}${num(g.rainEffect.perMm * 1000, 0)} g/día por cada mm diario de lluvia (${g.rainEffect.intervals} periodos entre pesajes)`
                    : "Aún sin pesajes suficientes para medir su efecto"}
                </b>
              </li>
            </ul>
            <label className="pd-target">
              Peso meta (kg)
              <input
                type="number"
                inputMode="numeric"
                min={50}
                max={1500}
                value={target}
                onChange={(e) =>
                  setTarget(Math.max(50, Math.min(1500, Number(e.target.value) || 0)))
                }
              />
            </label>
          </Panel>
          <Panel title="Peso proyectado" sub="Con la ganancia estimada de cada animal" wide>
            <DataTable
              cols={growCols}
              rows={g.animals}
              search={(x) => `${x.tag} ${x.category}`}
              placeholder="Buscar animal"
              empty="Registre al menos dos pesajes separados por tres semanas."
            />
          </Panel>
        </>
      )}

      {tab === "clima" && a.climate.days.length === 0 && (
        <Panel
          title="Sin datos de clima"
          sub="Se necesitan la ubicación de la finca y conexión una vez"
        >
          <p className="hint">
            {climateState === "sin-ubicacion"
              ? "Ubique la finca en el mapa (Configuración › Fincas) para traer el clima histórico y el pronóstico de 16 días."
              : "Aún no se ha podido descargar el clima. Se intenta de nuevo al tener señal."}
          </p>
        </Panel>
      )}
      {tab === "clima" && a.climate.days.length > 0 && (
        <>
          <div className="kit-stats">
            <Stat
              tone={a.climate.milkHeatDays ? "rojo" : "verde"}
              icon={<ThermometerSun size={18} />}
              label={`Días con ITH ≥ ${THI_MILK}`}
              value={String(a.climate.milkHeatDays)}
              meta="Próximos 16 días: baja la leche"
            />
            <Stat
              tone={a.climate.reproHeatDays ? "ambar" : "verde"}
              label={`Días con ITH ≥ ${THI_REPRO}`}
              value={String(a.climate.reproHeatDays)}
              meta="Baja la concepción"
            />
            <Stat
              tone="azul"
              icon={<CloudRain size={18} />}
              label="Lluvia esperada"
              value={`${num(a.climate.rainNext16, 0)} mm`}
              meta="Próximos 16 días"
            />
            <Stat
              tone="ambar"
              label="Leche que se perdería por calor"
              value={L(m.heat.litersLost)}
              meta="Con el efecto estimado del modelo"
            />
          </div>
          <Panel
            title="Índice de temperatura y humedad (ITH)"
            sub="Con la máxima del día y la humedad mínima. Verde: cómodo · ámbar: 68 a 71 · rojo: 72 o más"
            wide
          >
            <ThiStrip days={a.climate.days} />
          </Panel>
        </>
      )}

      {tab === "metodo" && (
        <Panel
          title="Cómo funcionan los modelos"
          sub="Todo se calcula en su dispositivo con los datos de su finca"
          wide
        >
          <ul className="pd-method">
            <li>
              <b>Leche.</b> Curva de lactancia de Wood: litros = a · tᵇ · e^(−c·t), con t los días
              en leche. Se ajusta en logaritmos por mínimos cuadrados con un nivel propio por
              lactancia (que se acerca al del hato cuando la vaca tiene pocos datos) y un término de
              estrés calórico: la producción baja en proporción a los puntos de ITH sobre 72. El
              rango del 80 % tiene en cuenta que el error de un día se parece al del día anterior.
              Una vaca se marca cuando dos de sus tres últimos ordeños quedan más de dos
              desviaciones por debajo de su curva.
            </li>
            <li>
              <b>Reproducción.</b> Regresión logística de la preñez de cada servicio según días
              posparto, servicio antes de 45 días, número de servicio, inseminación o monta, primer
              parto y calor medio de los 21 días previos sobre ITH 73. El resultado sale del
              diagnóstico, de un parto a término o de un nuevo servicio entre 18 y 60 días después.
              Se penaliza (ridge) para que pocos datos no den números extremos y se valida con
              validación cruzada en cinco partes.
            </li>
            <li>
              <b>Crecimiento.</b> Recta de peso contra tiempo para cada animal en el último año; la
              ganancia se combina con la de su grupo según cuántas pesadas tiene y qué tan separadas
              están (Bayes empírico). Si hay periodos suficientes entre pesajes, se mide el efecto
              de la lluvia y se usa con el pronóstico.
            </li>
            <ProjectionMethod p={proj.p} milk={false} />
            <li>
              <b>Límites.</b> Son estimaciones: mejoran con cada registro. No reemplazan el
              diagnóstico del veterinario. Sin ubicación de la finca, el clima no entra.
            </li>
          </ul>
          <h3 className="pd-sub">Fuentes</h3>
          <ul className="pd-refs">
            {SOURCES.map((s) => (
              <li key={s.u}>
                <a href={s.u} target="_blank" rel="noreferrer">
                  {s.t}
                </a>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </section>
  );
}
