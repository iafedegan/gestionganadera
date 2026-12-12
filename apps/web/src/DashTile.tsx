import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { haptic } from "./native";

/** Recuadro del Inicio: ícono, cifra, mini gráfica, frase corta y semáforo. */
export type DashState = "ok" | "warn" | "bad" | "none";
const STATE_TEXT: Record<DashState, string> = {
  ok: "va bien",
  warn: "para revisar",
  bad: "urgente",
  none: "",
};

export function DashTile(props: {
  icon: LucideIcon;
  tone: "verde" | "azul" | "ambar" | "violeta" | "rojo" | "sol";
  label: string;
  value: ReactNode;
  note: string;
  state: DashState;
  /** Mini gráfica entre la cifra y la frase. */
  viz?: ReactNode;
  /** Lo que se ve de más en los widgets medianos y grandes (listas cortas). */
  extra?: ReactNode;
  loading?: boolean;
  onClick(): void;
}) {
  const Icon = props.icon;
  return (
    <button
      type="button"
      className={`dash-tile dt-${props.tone} dts-${props.state}${props.loading ? " dt-loading" : ""}`}
      onClick={() => {
        haptic(8);
        props.onClick();
      }}
    >
      <span className="dt-head">
        <span className="dt-ic" aria-hidden="true">
          <Icon size={18} />
        </span>
        <span className="dt-label">{props.label}</span>
        {props.state !== "none" && (
          <span className={`dt-dot st-${props.state}`}>
            <span className="vh">{STATE_TEXT[props.state]}</span>
          </span>
        )}
      </span>
      <strong className="dt-value">{props.value}</strong>
      {props.viz}
      <span className="dt-note">{props.note}</span>
      {props.extra}
    </button>
  );
}
