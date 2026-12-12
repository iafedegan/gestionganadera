import { useEffect, useRef } from "react";
import type { ModuleKey } from "../modules";

/**
 * «Abrir el formulario X del módulo Y» desde fuera del módulo (botón Anotar, Inicio).
 * Quien pide deja la intención y navega; el módulo la toma al montarse o, si ya estaba
 * abierto, al recibir el evento. Se consume una sola vez.
 */

let pending: { module: ModuleKey; action: string; data: Record<string, string> } | null = null;
const EVENT = "gg-intent";

/** Datos para llenar de una vez el formulario que se abra (p. ej. el arete del animal). */
let prefill: { data: Record<string, string>; at: number } | null = null;

export function requestIntent(
  module: ModuleKey,
  action: string,
  data: Record<string, string> = {},
): void {
  pending = { module, action, data };
  prefill = Object.keys(data).length ? { data, at: Date.now() } : null;
  window.dispatchEvent(new Event(EVENT));
}

/** Lo que hay que dejar escrito en el próximo formulario; se usa una sola vez y vence pronto. */
export function takePrefill(): Record<string, string> {
  const p = prefill;
  prefill = null;
  return p && Date.now() - p.at < 15_000 ? p.data : {};
}

export function takeIntent(module: ModuleKey): string | null {
  if (pending?.module !== module) return null;
  const a = pending.action;
  pending = null;
  return a;
}

/** Llama a `run` con la acción pedida para este módulo, si es una de las `allowed`. */
export function useIntent<A extends string>(
  module: ModuleKey,
  allowed: readonly A[],
  run: (action: A, data: Record<string, string>) => void,
): void {
  const cb = useRef(run);
  cb.current = run;
  // biome-ignore lint/correctness/useExhaustiveDependencies: la lista de acciones es fija por módulo
  useEffect(() => {
    const check = () => {
      if (pending?.module !== module || !allowed.includes(pending.action as A)) return;
      const data = pending.data;
      const a = takeIntent(module) as A;
      cb.current(a, data);
    };
    check();
    window.addEventListener(EVENT, check);
    return () => window.removeEventListener(EVENT, check);
  }, [module]);
}
