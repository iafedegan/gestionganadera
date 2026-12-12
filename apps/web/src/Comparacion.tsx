import type { BenchmarkDto, BenchmarkMetricDto } from "@ganaderia/contracts";
import { Lock, MapPin, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { useFarms } from "./animals";
import { PageHead } from "./components";
import { num } from "./kit";
import { ApiError, NetworkError, api } from "./lib/api";
import { scale, standing } from "./lib/standing";
import type { ModuleKey } from "./modules";
import { useApp } from "./state";

function MetricCard({ m }: { m: BenchmarkMetricDto }) {
  const st = standing(m.mine, m.peers, m.better);
  const p = m.peers;
  const at = p ? scale([p.p25, p.p75, ...(m.mine === null ? [] : [m.mine])]) : null;
  const d = m.unit === "%" || m.unit === "L/día" ? 1 : 0;
  return (
    <article className="card cmp-card">
      <h3 className="cmp-title">{m.label}</h3>
      <p className="cmp-mine">
        {m.mine === null ? "—" : num(m.mine, d)} <small>{m.unit}</small>
      </p>
      {p && at ? (
        <>
          <div
            className="cmp-bar"
            role="img"
            aria-label={`Su finca ${m.mine === null ? "sin dato" : num(m.mine, d)}; mediana del grupo ${num(p.median, d)}; la mitad de las fincas entre ${num(p.p25, d)} y ${num(p.p75, d)} ${m.unit}.`}
          >
            <span
              className="cmp-band"
              style={{ left: `${at(p.p25)}%`, width: `${at(p.p75) - at(p.p25)}%` }}
            />
            <span className="cmp-median" style={{ left: `${at(p.median)}%` }} />
            {m.mine !== null && (
              <span className={`cmp-me t-${st.tone}`} style={{ left: `${at(m.mine)}%` }} />
            )}
          </div>
          <p className="hint">
            Mediana {num(p.median, d)} {m.unit} · la mitad de las fincas entre {num(p.p25, d)} y{" "}
            {num(p.p75, d)} · {p.n} fincas de {p.scope === "region" ? p.label : "todo el país"}
            {m.better === "bajo" ? " · menos es mejor" : ""}
          </p>
        </>
      ) : null}
      <p className={`cmp-st t-${st.tone}`}>{st.text}</p>
      <small className="hint">{m.formula}</small>
    </article>
  );
}

/**
 * Su finca frente a las de su región: el diferencial gremial. Solo con fincas que autorizaron
 * el uso agregado y anónimo, en grupos de al menos cinco.
 */
export function ComparacionScreen({ onModule }: { onModule(m: ModuleKey): void }) {
  const { orgId, online } = useApp();
  const farms = useFarms();
  const has = (sp: string) => farms.some((f) => f.species.split(",").includes(sp));
  const hasBufalos = has("bufalino");
  const hasBovinos = farms.length === 0 || has("bovino");
  const [species, setSpecies] = useState<"bovino" | "bufalino">("bovino");
  const [data, setData] = useState<BenchmarkDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hasBovinos && hasBufalos) setSpecies("bufalino");
  }, [hasBovinos, hasBufalos]);

  useEffect(() => {
    setData(null);
    setError(null);
    api
      .benchmark(orgId, species)
      .then(setData, (e: unknown) =>
        setError(
          e instanceof NetworkError
            ? "La comparación necesita conexión."
            : e instanceof ApiError
              ? e.message
              : "No se pudo cargar la comparación.",
        ),
      );
  }, [orgId, species]);

  return (
    <section className="page">
      <PageHead
        kicker="Comparación"
        icon={<Users size={30} aria-hidden="true" />}
        title="Su finca frente a la región"
        lead="Sus indicadores al lado de la mediana de las fincas de su departamento. Datos anónimos, solo de quienes los autorizaron."
      />
      {hasBufalos && hasBovinos && (
        <fieldset className="gen-actions plain-fieldset">
          <legend className="sr-only">Especie</legend>
          {(["bovino", "bufalino"] as const).map((s) => (
            <button
              key={s}
              type="button"
              className={species === s ? "btn btn-primary btn-sm" : "btn btn-ghost btn-sm"}
              aria-pressed={species === s}
              onClick={() => setSpecies(s)}
            >
              {s === "bovino" ? "Bovinos" : "Búfalos"}
            </button>
          ))}
        </fieldset>
      )}

      {error && (
        <div className="banner banner-info" role="alert">
          <span>{error}</span>
        </div>
      )}
      {!data && !error && (
        <div className="skeleton-list" aria-busy="true">
          <span />
          <span />
          <span />
        </div>
      )}

      {data && (
        <>
          <p className="cmp-scope hint">
            <MapPin size={16} aria-hidden="true" />{" "}
            {data.sample
              ? "Comparación con las otras cuentas de muestra."
              : data.region
                ? `Región: ${data.region}. Si allí hay menos de 5 fincas con el dato, se compara con todo el país.`
                : "Su ganadería no tiene departamento registrado: se compara con todo el país."}
          </p>
          {!data.contributes && (
            <div className="banner banner-info cmp-lock">
              <Lock size={18} aria-hidden="true" />
              <span>
                Para ver a las fincas de su región, su ganadería también debe aportar sus datos de
                forma agregada y anónima. Nadie ve los datos de su finca: solo entran a la mediana.
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={!online}
                onClick={() => onModule("configuracion")}
              >
                Autorizar en Mis datos
              </button>
            </div>
          )}
          <div className="cmp-grid">
            {data.metrics.map((m) => (
              <MetricCard key={m.key} m={m} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
