/**
 * La aplicación se abrió como app instalada (PWA) y no en una pestaña del navegador.
 * Además del modo de pantalla, la app instalada abre con `?source=pwa` (start_url del
 * manifiesto); se recuerda en la pestaña para que siga valiendo al navegar.
 */
export const isStandalone = (): boolean => {
  if (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  )
    return true;
  try {
    if (new URLSearchParams(location.search).get("source") === "pwa")
      sessionStorage.setItem("gg.pwa", "1");
    return sessionStorage.getItem("gg.pwa") === "1";
  } catch {
    return false;
  }
};

/**
 * En una pestaña del navegador, la sesión se recuerda solo mientras la pestaña siga abierta:
 * al recargar se reanuda; al cerrar la pestaña (o abrir otra) se vuelve a pedir la contraseña.
 */
const TAB_KEY = "gg.tab";
export const markTabSession = (on: boolean): void => {
  try {
    if (on) sessionStorage.setItem(TAB_KEY, "1");
    else sessionStorage.removeItem(TAB_KEY);
  } catch {
    /* sin almacenamiento: no se reanuda al recargar */
  }
};
const tabSession = (): boolean => {
  try {
    return sessionStorage.getItem(TAB_KEY) === "1";
  } catch {
    return false;
  }
};
/** Se puede reanudar la sesión sin contraseña: app instalada o recarga de la misma pestaña. */
export const canResume = (): boolean => isStandalone() || tabSession();
