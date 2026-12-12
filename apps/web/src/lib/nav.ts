import type { ModuleKey } from "../modules";

/**
 * Ir a otro módulo desde cualquier parte (una fila, una hoja), sin pasar `onModule` por todas
 * las pantallas. La app escucha el evento y navega con su historial y su transición.
 */
const EVENT = "gg-nav";

export function navigate(module: ModuleKey): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: module }));
}

export function onNavigate(cb: (m: ModuleKey) => void): () => void {
  const h = (e: Event) => cb((e as CustomEvent<ModuleKey>).detail);
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}
