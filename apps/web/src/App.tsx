import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ActivosScreen } from "./Activos";
import { AdminPanel } from "./AdminPanel";
import { AnimalPeekHost } from "./AnimalPeek";
import { ComparacionScreen } from "./Comparacion";
import { ContabilidadScreen } from "./Contabilidad";
import { ConsentGate } from "./Datos";
import { EconomiaScreen } from "./Economia";
import { CapacitacionScreen, ComunidadScreen, NoticiasScreen, TiendaScreen } from "./Ecosistema";
import { EdgeBack } from "./EdgeBack";
import { ExpedienteScreen } from "./Expediente";
import { ExtensionScreen } from "./Extension";
import { OnboardingWizard } from "./Onboarding";
import { PasturasScreen } from "./Pasturas";
import { PersonalScreen } from "./Personal";
import { ProyeccionScreen } from "./Prediccion";
import { ProduccionScreen } from "./Produccion";
// Registra los datos de ejemplo completos de la cuenta grande de muestra.
import "./erpRich";
import { ReproduccionScreen } from "./Reproduccion";
import { HAS_ROLE_HOME, RoleHome } from "./RoleHome";
import { SanidadScreen } from "./Sanidad";
import { Splash } from "./Splash";
import { StaffGate } from "./Tecnigan";
import { TrazabilidadScreen } from "./Trazabilidad";
import { VentasScreen } from "./Ventas";
import { AnimalsScreen } from "./animals";
import { api } from "./lib/api";
import { onNavigate } from "./lib/nav";
import { isDemoOrg } from "./lib/scope";
import { canSeeModule } from "./modules";
import { ModuleProto } from "./proto";
import { Home, Login, type ModuleKey, Shell } from "./screens";
import { SettingsScreen } from "./settings";
import { SETUP_MODULES, useSetup } from "./setup";
import { useApp } from "./state";
import { SuppliesScreen } from "./supplies";

const SCREENS: Partial<Record<ModuleKey, (go: (m: ModuleKey) => void) => ReactNode>> = {
  expediente: (go) => <ExpedienteScreen onModule={go} />,
  trazabilidad: (go) => <TrazabilidadScreen onModule={go} />,
  animales: () => <AnimalsScreen />,
  compras: () => <SuppliesScreen />,
  configuracion: () => <SettingsScreen />,
  produccion: () => <ProduccionScreen />,
  reproduccion: () => <ReproduccionScreen />,
  sanidad: () => <SanidadScreen />,
  pasturas: () => <PasturasScreen />,
  proyeccion: () => <ProyeccionScreen />,
  comparacion: (go) => <ComparacionScreen onModule={go} />,
  economia: () => <EconomiaScreen />,
  asistencia: () => <ExtensionScreen />,
  ventas: () => <VentasScreen />,
  personal: () => <PersonalScreen />,
  activos: () => <ActivosScreen />,
  contabilidad: () => <ContabilidadScreen />,
  noticias: () => <NoticiasScreen />,
  capacitacion: () => <CapacitacionScreen />,
  tienda: () => <TiendaScreen />,
  comunidad: () => <ComunidadScreen />,
};

export function App() {
  const { session, role, acceptInvitation, notify, booting } = useApp();
  const [module, setModule] = useState<ModuleKey>("inicio");
  const current = useRef<ModuleKey>("inicio");
  /** Pantallas por las que se pasó, para volver atrás (botón atrás o deslizar desde el borde). */
  const trail = useRef<ModuleKey[]>([]);
  /** Cambio de pantalla con transición suave del navegador (View Transitions), si la hay. */
  const show = useCallback((m: ModuleKey, dir: "fwd" | "back") => {
    current.current = m;
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (!doc.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setModule(m);
      return;
    }
    // La dirección decide si la pantalla nueva entra por la derecha o por la izquierda.
    document.documentElement.dataset.nav = dir;
    doc.startViewTransition(() => flushSync(() => setModule(m)));
  }, []);
  const go = useCallback(
    (m: ModuleKey) => {
      if (m === current.current) return;
      trail.current.push(current.current);
      if (trail.current.length > 30) trail.current.shift();
      history.pushState({ gg: m }, "");
      show(m, "fwd");
    },
    [show],
  );
  // Botón atrás del celular o del navegador: vuelve a la pantalla anterior de la app.
  useEffect(() => {
    const back = () => {
      const prev = trail.current.pop();
      if (prev) show(prev, "back");
    };
    window.addEventListener("popstate", back);
    const off = onNavigate(go);
    return () => {
      window.removeEventListener("popstate", back);
      off();
    };
  }, [go, show]);
  const [syncOpen, setSyncOpen] = useState(false);
  const setup = useSetup();

  // Invitación pendiente de alguien que ya tenía cuenta: se acepta apenas inicia sesión.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de usuario
  useEffect(() => {
    if (!session) return;
    // El enlace puede abrirse con la sesión ya iniciada.
    let code: string | null = new URLSearchParams(location.search).get("invitacion");
    try {
      code = sessionStorage.getItem("gg.invite") ?? code;
      sessionStorage.removeItem("gg.invite");
    } catch {
      /* sin almacenamiento de sesión */
    }
    if (new URLSearchParams(location.search).has("invitacion"))
      history.replaceState(null, "", location.pathname);
    if (!code) return;
    // Quien se registró con la invitación ya la usó: la vista previa falla y no se hace nada.
    const pending = code;
    void api
      .previewInvitation(pending)
      .then(() => acceptInvitation(pending))
      .then(
        (r) => {
          if (r.ok) notify("Invitación aceptada: ya tiene acceso a la nueva ganadería.", "ok");
          else notify(r.message, "warn");
        },
        () => undefined,
      );
  }, [session?.userId]);

  if (booting) return <Splash />;
  if (!session) return <Login />;
  // El administrador de la plataforma no es ganadero: solo ve su panel.
  if (session.platformAdmin) return <AdminPanel />;
  if (session.onboardingPending && !session.platformAdmin) return <OnboardingWizard />;
  // Sin ganaderías: personal del gremio (Secretario Técnico) o una cuenta aún sin invitación.
  if (session.memberships.length === 0) return <StaffGate />;

  // Mientras falte la configuración mínima (finca, área, ubicación y animales) solo se abren
  // Inicio y los módulos que sirven para completarla. La cuenta demostrativa no se bloquea.
  const locked =
    !setup.loading && !setup.ready && !isDemoOrg(session.memberships[0]?.organizationName);
  // Si el rol no permite el módulo (p. ej. un veterinario y Economía), se muestra Inicio.
  const shown: ModuleKey =
    canSeeModule(module, role) && (!locked || SETUP_MODULES.includes(module)) ? module : "inicio";

  return (
    <>
      {/* Protocolo de datos: la autorización se pide antes de seguir registrando. */}
      <ConsentGate />
      <Shell
        module={shown}
        onModule={go}
        syncOpen={syncOpen}
        onSyncOpen={setSyncOpen}
        locked={locked}
      >
        {shown === "inicio" && !locked && role && HAS_ROLE_HOME.includes(role) ? (
          <RoleHome onOpenSync={() => setSyncOpen(true)} onModule={go} />
        ) : shown === "inicio" ? (
          <Home onOpenSync={() => setSyncOpen(true)} onModule={go} setup={locked ? setup : null} />
        ) : (
          (SCREENS[shown] ?? (() => <ModuleProto module={shown} />))(go)
        )}
      </Shell>
      <AnimalPeekHost onModule={go} />
      <EdgeBack canGoBack={module !== "inicio" || trail.current.length > 0} />
    </>
  );
}
