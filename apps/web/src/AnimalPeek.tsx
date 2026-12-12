import { can } from "@ganaderia/domain";
import {
  Baby,
  ChevronRight,
  Heart,
  type LucideIcon,
  Milk,
  Scale,
  ShieldAlert,
  Sparkles,
  Syringe,
  X,
} from "lucide-react";
import { type MouseEvent, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LineChart, num } from "./kit";
import { CATEGORY_LABEL, todayLocal } from "./labels";
import { activeWithdrawals, milkSummary, weightSummary } from "./lib/animalHistory";
import { FLAG_LABEL, ageText, animalInfo } from "./lib/animalTags";
import { requestIntent } from "./lib/intent";
import { type AnimalDetail, type LocalAnimalEvent, localdb } from "./lib/localdb";
import { type ModuleKey, canSeeModule } from "./modules";
import { haptic, useSwipeDismiss } from "./native";
import { useApp } from "./state";

/**
 * Ficha rápida: tocar el arete de un animal en cualquier tabla abre una hoja con lo importante
 * (leche, peso, estado reproductivo, retiros) y botones para anotarle algo de una vez, con el
 * formulario ya lleno con su arete. Desde ahí se llega a la hoja de vida completa.
 */

const EVENT = "gg-animal";

/** «15 dic»: fecha corta para la ficha (el año se sobreentiende). */
const corta = (d: string) =>
  new Date(`${d}T12:00:00`)
    .toLocaleDateString("es-CO", { day: "numeric", month: "short" })
    .replace(".", "");

/** Abre la ficha rápida del animal con ese arete, desde cualquier parte de la app. */
export function openAnimal(tag: string): void {
  haptic(8);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: tag }));
}

/** El arete como botón: se ve igual que antes, pero abre la ficha rápida. */
export function AnimalTag({ tag }: { tag: string }) {
  return (
    <button
      type="button"
      className="atag mono"
      aria-label={`Ver ficha de ${tag}`}
      onClick={(e: MouseEvent) => {
        // Dentro de una fila que también se toca: solo abre la ficha.
        e.stopPropagation();
        openAnimal(tag);
      }}
    >
      {tag}
    </button>
  );
}

interface Action {
  id: string;
  label: string;
  icon: LucideIcon;
  module: ModuleKey;
  action: string;
  tone: string;
  females?: boolean;
}

const ACTIONS: Action[] = [
  {
    id: "ordeno",
    label: "Ordeño",
    icon: Milk,
    module: "produccion",
    action: "ordeno",
    tone: "azul",
    females: true,
  },
  { id: "peso", label: "Pesaje", icon: Scale, module: "produccion", action: "peso", tone: "azul" },
  {
    id: "sanidad",
    label: "Vacuna o tratamiento",
    icon: Syringe,
    module: "sanidad",
    action: "evento",
    tone: "rojo",
  },
  {
    id: "celo",
    label: "Celo",
    icon: Sparkles,
    module: "reproduccion",
    action: "celo",
    tone: "ambar",
    females: true,
  },
  {
    id: "servicio",
    label: "Servicio",
    icon: Heart,
    module: "reproduccion",
    action: "servicio",
    tone: "ambar",
    females: true,
  },
  {
    id: "parto",
    label: "Parto",
    icon: Baby,
    module: "reproduccion",
    action: "parto",
    tone: "ambar",
    females: true,
  },
];

type Peek =
  | { state: "cargando"; tag: string }
  | { state: "no"; tag: string }
  | { state: "ok"; tag: string; a: AnimalDetail; events: LocalAnimalEvent[] };

export function AnimalPeekHost({ onModule }: { onModule(m: ModuleKey): void }) {
  const { orgId, role, dataVersion } = useApp();
  const [peek, setPeek] = useState<Peek | null>(null);
  const close = () => setPeek(null);
  const swipe = useSwipeDismiss<HTMLElement>(close);
  const tag = peek?.tag ?? null;

  useEffect(() => {
    const open = (e: Event) => {
      const t = (e as CustomEvent<string>).detail;
      if (t) setPeek({ state: "cargando", tag: t });
    };
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion relee tras anotar algo
  useEffect(() => {
    if (!tag) return;
    let alive = true;
    void (async () => {
      const found = (await localdb.listAnimals({ orgId, q: tag })).find((x) => x.tag === tag);
      const a = found ? await localdb.getAnimal(found.id) : null;
      if (!alive) return;
      if (!a) {
        setPeek({ state: "no", tag });
        return;
      }
      const events = await localdb.listAnimalEvents(orgId, a.id);
      if (alive) setPeek({ state: "ok", tag, a, events });
    })();
    return () => {
      alive = false;
    };
  }, [tag, orgId, dataVersion]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: cerrar no cambia entre renders
  useEffect(() => {
    if (!peek) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [peek]);

  if (!peek) return null;
  const go = (m: ModuleKey, action: string, data: Record<string, string>) => {
    haptic(10);
    requestIntent(m, action, data);
    close();
    onModule(m);
  };
  const canWrite = role !== null && can(role, "event.write");

  return createPortal(
    <>
      <button
        type="button"
        className="backdrop"
        aria-label="Cerrar"
        tabIndex={-1}
        onClick={close}
      />
      <aside
        className="sheet-panel peek-sheet"
        aria-label={`Ficha de ${peek.tag}`}
        ref={swipe.ref}
        {...swipe.bind}
      >
        <span className="grabber" aria-hidden="true" />
        <button type="button" className="peek-close" aria-label="Cerrar" onClick={close}>
          <X size={18} aria-hidden="true" />
        </button>
        {peek.state === "cargando" && (
          <div className="peek-head">
            <span className="peek-av skel" aria-hidden="true" />
            <div>
              <h2>{peek.tag}</h2>
              <p>Buscando…</p>
            </div>
          </div>
        )}
        {peek.state === "no" && (
          <>
            <div className="peek-head">
              <span className="peek-av" aria-hidden="true">
                ?
              </span>
              <div>
                <h2>{peek.tag}</h2>
                <p>No está en los animales guardados en este dispositivo.</p>
              </div>
            </div>
            {canSeeModule("animales", role) && (
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => go("animales", "registrar", { tag: peek.tag })}
              >
                Registrar este animal
              </button>
            )}
          </>
        )}
        {peek.state === "ok" && (
          <PeekBody
            a={peek.a}
            events={peek.events}
            actions={ACTIONS.filter(
              (x) =>
                canWrite && canSeeModule(x.module, role) && (!x.females || peek.a.sex === "hembra"),
            )}
            onAction={(x) => go(x.module, x.action, { tag: peek.a.tag, sujeto: peek.a.tag })}
            onFull={() => go("animales", "ver", { tag: peek.a.tag })}
          />
        )}
      </aside>
    </>,
    document.body,
  );
}

function PeekBody(props: {
  a: AnimalDetail;
  events: LocalAnimalEvent[];
  actions: Action[];
  onAction(x: Action): void;
  onFull(): void;
}) {
  const { a, events } = props;
  const today = todayLocal();
  const info = animalInfo(events, today).get(a.id);
  const milk = milkSummary(events);
  const weight = weightSummary(events);
  const wd = activeWithdrawals(events, today);
  const lastMilk = milk.days.slice(-30);
  const age = ageText(a.birthDate?.date ?? null, today);
  const lastServ = events.find((e) => e.type === "servicio");
  const lastBirth = events.find((e) => e.type === "parto");
  return (
    <>
      <div className="peek-head">
        <span className={`peek-av herd-av cat-${a.category}`} aria-hidden="true">
          {(CATEGORY_LABEL[a.category] ?? "?").slice(0, 2)}
        </span>
        <div>
          <h2>{a.tag}</h2>
          <p>
            {[CATEGORY_LABEL[a.category], a.species === "bufalino" ? "Búfalo" : "Bovino", age]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {(info?.flags.length ?? 0) > 0 && (
            <span className="herd-flags">
              {info?.flags.map((f) => (
                <em key={f} className={`f-${f}`}>
                  {FLAG_LABEL[f]}
                </em>
              ))}
            </span>
          )}
        </div>
      </div>

      {wd.items.length > 0 && (
        <p className="peek-warn">
          <ShieldAlert size={16} aria-hidden="true" />
          En retiro
          {wd.milkUntil ? ` · leche hasta el ${corta(wd.milkUntil)}` : ""}
          {wd.meatUntil ? ` · carne hasta el ${corta(wd.meatUntil)}` : ""}
        </p>
      )}

      <div className="peek-facts">
        {milk.days.length > 0 && (
          <div>
            <small>Leche, promedio</small>
            <strong>{num(milk.average)} L</strong>
            <small>{milk.peak ? `Pico ${num(milk.peak.liters)} L` : ""}</small>
          </div>
        )}
        {weight.last && (
          <div>
            <small>Último peso</small>
            <strong>{num(weight.last.kg, 0)} kg</strong>
            <small>
              {weight.averageGainG !== null
                ? `${num(weight.averageGainG, 0)} g/día`
                : corta(weight.last.date)}
            </small>
          </div>
        )}
        {a.sex === "hembra" && (
          <div>
            <small>Último servicio</small>
            <strong>{lastServ ? corta(lastServ.occurredOn) : "—"}</strong>
            <small>{lastBirth ? `Parto ${corta(lastBirth.occurredOn)}` : "Sin partos"}</small>
          </div>
        )}
        <div>
          <small>Registros</small>
          <strong>{num(events.length, 0)}</strong>
          <small>{events[0] ? `Último ${corta(events[0].occurredOn)}` : "Ninguno"}</small>
        </div>
      </div>

      {lastMilk.length > 1 && (
        <div className="peek-chart">
          <LineChart
            height={150}
            unit="L"
            labels={lastMilk.map((d) => corta(d.date).replace(/ de \d{4}$/, ""))}
            series={[
              { name: "Leche por día", tone: "azul", points: lastMilk.map((d) => d.liters) },
            ]}
          />
        </div>
      )}

      {props.actions.length > 0 && (
        <>
          <h3 className="peek-sec">Anotarle</h3>
          <div className="peek-actions">
            {props.actions.map((x) => (
              <button
                key={x.id}
                type="button"
                className={`peek-act q-${x.tone}`}
                onClick={() => props.onAction(x)}
              >
                <span className="q-ic" aria-hidden="true">
                  <x.icon size={20} />
                </span>
                {x.label}
              </button>
            ))}
          </div>
        </>
      )}
      <button type="button" className="peek-full" onClick={props.onFull}>
        Ver hoja de vida completa <ChevronRight size={18} aria-hidden="true" />
      </button>
    </>
  );
}
