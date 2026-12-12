import { useSyncExternalStore } from "react";

/**
 * Modo sencillo del menú: por defecto cada persona ve solo lo esencial y el resto queda en
 * «Más herramientas». La elección se guarda por usuario en este dispositivo y se comparte entre
 * el menú lateral y el del celular.
 */

const key = (userId: string) => `gg.menu.completo.${userId}`;
const listeners = new Set<() => void>();

export function isSimpleMenu(userId: string | null | undefined): boolean {
  if (!userId) return true;
  try {
    return localStorage.getItem(key(userId)) !== "1";
  } catch {
    return true;
  }
}

export function setSimpleMenu(userId: string | null | undefined, simple: boolean): void {
  if (!userId) return;
  try {
    if (simple) localStorage.removeItem(key(userId));
    else localStorage.setItem(key(userId), "1");
  } catch {
    /* sin almacenamiento: vale mientras la app siga abierta */
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  window.addEventListener("storage", l);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", l);
  };
}

export function useSimpleMenu(userId: string | null | undefined): [boolean, (v: boolean) => void] {
  const simple = useSyncExternalStore(
    subscribe,
    () => isSimpleMenu(userId),
    () => true,
  );
  return [simple, (v) => setSimpleMenu(userId, v)];
}
