import type {
  TransferAnimalDto,
  TransferDto,
  TransferPreview,
  TransferStatus,
} from "@ganaderia/contracts";
import { ArrowLeftRight, Check, Copy, Search, Share2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFarms } from "./animals";
import { Badge, Tabs, type Tone } from "./kit";
import { CATEGORY_LABEL, SPECIES_LABEL, fecha } from "./labels";
import { ApiError, NetworkError, api } from "./lib/api";
import { type LocalAnimal, localdb } from "./lib/localdb";
import { useApp } from "./state";

type Tab = "entregar" | "recibir" | "lista";

const STATUS: Record<TransferStatus, { label: string; tone: Tone }> = {
  pendiente: { label: "Esperando al comprador", tone: "ambar" },
  aceptada: { label: "Aceptado: falta confirmar", tone: "azul" },
  completada: { label: "Completado", tone: "verde" },
  cancelada: { label: "Cancelado", tone: "gris" },
  rechazada: { label: "Rechazado", tone: "rojo" },
  vencida: { label: "Código vencido", tone: "gris" },
};

const errText = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : e instanceof NetworkError
      ? "Sin conexión: los traspasos necesitan internet."
      : "No se pudo completar. Intente de nuevo.";

const hours = (iso: string) => Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 36e5));

function AnimalsSummary({ animals }: { animals: TransferAnimalDto[] }) {
  const events = animals.reduce((s, a) => s + a.events, 0);
  return (
    <>
      <ul className="tr-animals">
        {animals.map((a) => (
          <li key={a.tag}>
            <b className="mono">{a.tag}</b>
            <span>
              {SPECIES_LABEL[a.species]} · {CATEGORY_LABEL[a.category]}
              {a.birthDate ? ` · nació ${fecha(a.birthDate)}` : ""}
            </span>
            <small>{a.events} registros</small>
          </li>
        ))}
      </ul>
      <p className="hint">
        {animals.length} {animals.length === 1 ? "animal" : "animales"} con {events} registros de
        historia (servicios, diagnósticos, partos, pesajes, leche y sanidad). Los costos no se
        comparten.
      </p>
    </>
  );
}

/**
 * Venta o entrega de animales a otra ganadería con su historia: código de un solo uso y doble
 * confirmación (acepta quien recibe, confirma quien entrega). Requiere conexión.
 */
export function TransfersDialog({ onClose }: { onClose(): void }) {
  const { orgId, online, notify, syncNow, session } = useApp();
  const orgName =
    session?.memberships.find((m) => m.organizationId === orgId)?.organizationName ?? "";
  const farms = useFarms();
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>("entregar");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Entregar
  const [farmId, setFarmId] = useState("");
  const [animals, setAnimals] = useState<LocalAnimal[]>([]);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [made, setMade] = useState<{ code: string; transfer: TransferDto } | null>(null);
  const [copied, setCopied] = useState(false);

  // Recibir
  const [code, setCode] = useState("");
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [destFarm, setDestFarm] = useState("");
  const [accepted, setAccepted] = useState<TransferDto | null>(null);

  // Lista
  const [items, setItems] = useState<TransferDto[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    if (!farmId && farms[0]) setFarmId(farms[0].id);
    if (!destFarm && farms[0]) setDestFarm(farms[0].id);
  }, [farms, farmId, destFarm]);
  useEffect(() => {
    if (!farmId) return;
    setPicked(new Set());
    void localdb
      .listAnimals({ orgId, farmId, limit: 5000 })
      .then((rows) =>
        setAnimals(rows.filter((r) => r.status === "activo" && r.syncState === "sincronizado")),
      );
  }, [orgId, farmId]);

  const load = useCallback(() => {
    setItems(null);
    api.transfers(orgId).then(
      (r) => setItems(r.items),
      (e: unknown) => {
        setItems([]);
        setError(errText(e));
      },
    );
  }, [orgId]);
  useEffect(() => {
    if (tab === "lista") load();
  }, [tab, load]);

  const shown = useMemo(() => {
    const t = q.trim().toUpperCase();
    return t ? animals.filter((a) => a.tag.includes(t)) : animals;
  }, [animals, q]);

  function close() {
    ref.current?.close();
    onClose();
  }

  function toggle(id: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function run<T>(fn: () => Promise<T>): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errText(e));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    const r = await run(() =>
      api.createTransfer({
        organizationId: orgId,
        farmId,
        animalIds: [...picked],
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    );
    if (r) {
      setMade(r);
      setPicked(new Set());
    }
  }

  async function find() {
    setPreview(null);
    setAccepted(null);
    const r = await run(() => api.previewTransfer(code));
    if (r) setPreview(r);
  }

  async function accept() {
    const r = await run(() =>
      api.acceptTransfer({ organizationId: orgId, farmId: destFarm, code }),
    );
    if (r) {
      setAccepted(r.transfer);
      setPreview(null);
      setCode("");
    }
  }

  async function confirm(t: TransferDto) {
    const r = await run(() => api.confirmTransfer(orgId, t.id));
    setConfirming(null);
    if (r) {
      notify(
        `Entrega confirmada: ${r.moved} animales salieron del inventario con ${r.events} registros de historia.`,
        "ok",
      );
      void syncNow();
      load();
    }
  }

  async function closeOne(t: TransferDto) {
    const r = await run(() => api.closeTransfer(orgId, t.id));
    if (r) {
      notify(t.side === "vende" ? "Traspaso cancelado." : "Traspaso rechazado.", "info");
      load();
    }
  }

  const shareText = made
    ? `${orgName} le entrega ${made.transfer.animals.length} animales en GanSmart. En Animales › Traspasos › Recibir, escriba el código ${made.code}. Vence en 72 horas.`
    : "";

  return (
    <dialog ref={ref} className="dialog dialog-form" onClose={onClose} aria-labelledby="tr-title">
      <div className="dialog-head">
        <button type="button" className="icon-btn" aria-label="Cerrar" onClick={close}>
          <X size={22} />
        </button>
        <h2 id="tr-title">Traspaso de animales</h2>
        {!online && <span className="pill pill-warn">Sin conexión</span>}
      </div>
      <div className="dialog-body">
        <Tabs
          value={tab}
          onChange={(k) => {
            setTab(k);
            setError(null);
          }}
          tabs={[
            { key: "entregar", label: "Entregar" },
            { key: "recibir", label: "Recibir" },
            { key: "lista", label: "Mis traspasos" },
          ]}
        />

        {tab === "entregar" &&
          (made ? (
            <section className="fsec inv-done">
              <p>
                Envíe este código a quien recibe. Cuando lo acepte, usted confirma la entrega en
                «Mis traspasos» y los animales pasan con toda su historia.
              </p>
              <div className="inv-code" aria-label="Código del traspaso">
                {made.code}
              </div>
              <small className="hint">Sirve una sola vez y vence en 72 horas.</small>
              <a
                className="btn btn-primary btn-block"
                href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                target="_blank"
                rel="noreferrer"
              >
                <Share2 size={18} aria-hidden="true" /> Enviar por WhatsApp
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(made.code);
                    setCopied(true);
                  } catch {
                    /* sin portapapeles */
                  }
                }}
              >
                {copied ? (
                  <Check size={18} aria-hidden="true" />
                ) : (
                  <Copy size={18} aria-hidden="true" />
                )}{" "}
                {copied ? "Copiado" : "Copiar código"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => setMade(null)}
              >
                Entregar otros animales
              </button>
            </section>
          ) : (
            <section className="fsec">
              <p className="hint">
                Escoja los animales que vende o entrega a otra ganadería que use GanSmart. Llegan
                con su historia; aquí quedan como vendidos.
              </p>
              {farms.length > 1 && (
                <label>
                  Finca
                  <select value={farmId} onChange={(e) => setFarmId(e.target.value)}>
                    {farms.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                <span className="sr-only">Buscar por arete</span>
                <input
                  type="search"
                  placeholder="Buscar por arete"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </label>
              <fieldset className="tr-pick plain-fieldset">
                <legend className="sr-only">Animales</legend>
                {shown.length === 0 ? (
                  <p className="hint">
                    No hay animales sincronizados en esta finca. Los que esperan envío aparecen al
                    sincronizar.
                  </p>
                ) : (
                  shown.slice(0, 300).map((a) => (
                    <label key={a.id} className={picked.has(a.id) ? "tr-opt on" : "tr-opt"}>
                      <input
                        type="checkbox"
                        checked={picked.has(a.id)}
                        onChange={() => toggle(a.id)}
                      />
                      <b className="mono">{a.tag}</b>
                      <span>
                        {SPECIES_LABEL[a.species]} · {CATEGORY_LABEL[a.category]}
                      </span>
                    </label>
                  ))
                )}
              </fieldset>
              <label>
                Nota para quien recibe (opcional)
                <textarea
                  rows={2}
                  maxLength={300}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ej. Venta acordada el 10 de diciembre"
                />
              </label>
            </section>
          ))}

        {tab === "recibir" &&
          (accepted ? (
            <section className="fsec inv-done">
              <p>
                <b>Aceptado.</b> Avise a {accepted.sellerOrganization} para que confirme la entrega.
                Al confirmar, los {accepted.animals.length} animales entran a {accepted.buyerFarm}{" "}
                con su historia en la siguiente sincronización.
              </p>
            </section>
          ) : (
            <section className="fsec">
              <label>
                Código que le enviaron
                <input
                  className="mono input-lg"
                  autoCapitalize="characters"
                  autoComplete="off"
                  maxLength={20}
                  placeholder="XXXXX-XXXXX"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                />
              </label>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy || !online || code.trim().length < 6}
                onClick={() => void find()}
              >
                <Search size={18} aria-hidden="true" /> Buscar
              </button>
              {preview && (
                <>
                  <p>
                    <b>{preview.sellerOrganization}</b> ({preview.sellerFarm}) le entrega:
                  </p>
                  {preview.note && <p className="hint">«{preview.note}»</p>}
                  <AnimalsSummary animals={preview.animals} />
                  <label>
                    Finca donde llegan
                    <select value={destFarm} onChange={(e) => setDestFarm(e.target.value)}>
                      {farms.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <small className="hint">
                    El código vence en {hours(preview.expiresAt)} horas.
                  </small>
                </>
              )}
            </section>
          ))}

        {tab === "lista" && (
          <section className="fsec">
            {items === null ? (
              <div className="skeleton-list" aria-busy="true">
                <span />
                <span />
              </div>
            ) : items.length === 0 ? (
              <p className="hint">Aún no hay traspasos.</p>
            ) : (
              <ul className="tr-list">
                {items.map((t) => (
                  <li key={t.id}>
                    <div className="tr-row">
                      <ArrowLeftRight size={18} aria-hidden="true" />
                      <b>
                        {t.side === "vende"
                          ? `Entrega${t.buyerOrganization ? ` a ${t.buyerOrganization}` : ""}`
                          : `Recibe de ${t.sellerOrganization}`}
                      </b>
                      <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
                    </div>
                    <small className="hint">
                      {t.animals.length} animales:{" "}
                      {t.animals
                        .slice(0, 8)
                        .map((a) => a.tag)
                        .join(", ")}
                      {t.animals.length > 8 ? "…" : ""} · {fecha(t.createdAt.slice(0, 10))}
                      {t.buyerFarm ? ` · destino ${t.buyerFarm}` : ""}
                    </small>
                    {confirming === t.id ? (
                      <div className="tr-confirm" role="alert">
                        <p>
                          ¿Confirmar? Los {t.animals.length} animales saldrán de su inventario como
                          vendidos y entrarán a {t.buyerOrganization} con su historia. No se puede
                          deshacer.
                        </p>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          onClick={() => void confirm(t)}
                        >
                          Sí, confirmar entrega
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setConfirming(null)}
                        >
                          Volver
                        </button>
                      </div>
                    ) : (
                      <div className="tr-actions">
                        {t.side === "vende" && t.status === "aceptada" && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy || !online}
                            onClick={() => setConfirming(t.id)}
                          >
                            Confirmar entrega
                          </button>
                        )}
                        {((t.side === "vende" &&
                          (t.status === "pendiente" || t.status === "aceptada")) ||
                          (t.side === "compra" && t.status === "aceptada")) && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busy || !online}
                            onClick={() => void closeOne(t)}
                          >
                            {t.side === "vende" ? "Cancelar" : "Rechazar"}
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </div>

      {tab === "entregar" && !made && (
        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !online || picked.size === 0}
            onClick={() => void create()}
          >
            {picked.size > 0 ? `Generar código para ${picked.size}` : "Generar código"}
          </button>
        </div>
      )}
      {tab === "recibir" && preview && (
        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !online || !destFarm}
            onClick={() => void accept()}
          >
            Aceptar {preview.animals.length} animales
          </button>
        </div>
      )}
    </dialog>
  );
}
