import type { NotebookEntry, NotebookReadReply } from "@ganaderia/contracts";
import { Camera, CheckCircle2, ScanText, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type EventInput, useHerdData } from "./herdData";
import { fmtDate, iso, num, today } from "./kit";
import { ApiError, NetworkError, api } from "./lib/api";
import { isDemoEmail } from "./lib/avatar";
import { localAi } from "./lib/localAi";
import { fitWithin } from "./lib/media";
import { useApp } from "./state";

/** Foto lista para leer: lado mayor de 1800 px, JPEG. La letra a mano necesita resolución. */
async function preparePhoto(file: File): Promise<{ data: string } | { error: string }> {
  if (!file.type.startsWith("image/")) return { error: "Elija una foto de la hoja." };
  const img = await createImageBitmap(file);
  const size = fitWithin(img.width, img.height, 1800);
  const canvas = document.createElement("canvas");
  canvas.width = size.w;
  canvas.height = size.h;
  canvas.getContext("2d")?.drawImage(img, 0, 0, size.w, size.h);
  img.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
  if (!blob || blob.size > 2_200_000) return { error: "No se pudo reducir la foto." };
  const data = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  return { data };
}

function describe(e: NotebookEntry): string {
  switch (e.type) {
    case "leche":
      return `Leche ${num(e.liters)} L${e.shift ? ` · ${e.shift.toLowerCase()}` : ""}`;
    case "peso":
      return `Peso ${num(e.kg, 0)} kg`;
    case "servicio":
      return `Servicio${e.via ? ` ${e.via}` : ""}${e.sire ? ` · ${e.sire}` : ""}`;
    case "dx":
      return `Diagnóstico: ${e.result}`;
    case "parto":
      return `Parto${e.calfTag ? ` · cría ${e.calfTag}` : ""}${e.calfSex ? ` (${e.calfSex.toLowerCase()})` : ""}`;
    case "celo":
      return "Celo";
    case "secado":
      return "Secado";
  }
}

const NOTE = { note: "Desde la foto del cuaderno" };

/**
 * Foto del cuaderno de campo: la IA propone los registros y la persona marca cuáles guardar.
 * Lo dudoso nunca se guarda solo: queda en la lista «registre a mano».
 */
export function NotebookScanDialog({ onClose }: { onClose(): void }) {
  const { orgId, online, notify, session } = useApp();
  const herd = useHerdData();
  const ref = useRef<HTMLDialogElement>(null);
  const [sheetDate, setSheetDate] = useState(iso(today()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<NotebookReadReply | null>(null);
  const [checked, setChecked] = useState<boolean[]>([]);
  const [shift, setShift] = useState<"Mañana" | "Tarde">("Mañana");
  const [weighMethod, setWeighMethod] = useState<"Báscula" | "Cinta" | "Estimado">("Báscula");
  const [dxMethod, setDxMethod] = useState<"Palpación rectal" | "Ecografía">("Palpación rectal");
  const ownAi = session && isDemoEmail(session.email) ? localAi(session.userId) : null;

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const known = (tag: string) => Boolean(herd.real && herd.animalOf(tag));
  const dateOf = (e: NotebookEntry) => e.date ?? sheetDate;

  function close() {
    ref.current?.close();
    onClose();
  }

  async function read(file: File | undefined) {
    if (!file) return;
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const photo = await preparePhoto(file);
      if ("error" in photo) {
        setError(photo.error);
        return;
      }
      const r = await api.readNotebook({
        organizationId: orgId,
        image: photo.data,
        mediaType: "image/jpeg",
        ...(ownAi ? { ownAi } : {}),
      });
      setResult(r);
      setChecked(r.entries.map((e) => known(e.tag)));
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : e instanceof NetworkError
            ? "Leer la foto necesita conexión. Tómela ahora y léala cuando tenga señal."
            : "No se pudo leer la foto.",
      );
    } finally {
      setBusy(false);
    }
  }

  function toEvent(e: NotebookEntry): EventInput {
    const occurredOn = dateOf(e);
    switch (e.type) {
      case "leche":
        return { type: "leche", occurredOn, data: { liters: e.liters, shift: e.shift ?? shift } };
      case "peso":
        return { type: "peso", occurredOn, data: { kg: e.kg, method: weighMethod } };
      case "servicio":
        return {
          type: "servicio",
          occurredOn,
          data: { via: e.via ?? "IA", sire: e.sire?.trim() || "Sin dato", ...NOTE },
        };
      case "dx":
        return { type: "dx", occurredOn, data: { result: e.result, method: dxMethod, ...NOTE } };
      case "parto":
        return {
          type: "parto",
          occurredOn,
          data: {
            ...(e.calfTag ? { calfTag: e.calfTag } : {}),
            ...(e.calfSex ? { calfSex: e.calfSex } : {}),
            ...NOTE,
          },
        };
      case "celo":
      case "secado":
        return { type: e.type, occurredOn, data: NOTE };
    }
  }

  async function save() {
    if (!result) return;
    const items = result.entries
      .filter((e, i) => checked[i] && known(e.tag))
      .map((e) => ({ tag: e.tag, event: toEvent(e) }));
    if (items.length === 0) return;
    setBusy(true);
    try {
      await herd.record(items);
      notify(
        `${items.length} registros guardados desde el cuaderno.${online ? "" : " Se enviarán al reconectar."}`,
        "ok",
      );
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron guardar.");
    } finally {
      setBusy(false);
    }
  }

  const has = (t: NotebookEntry["type"]) => result?.entries.some((e) => e.type === t) ?? false;
  const selected = result ? result.entries.filter((e, i) => checked[i] && known(e.tag)).length : 0;

  return (
    <dialog ref={ref} className="dialog dialog-form" onClose={onClose} aria-labelledby="nb-title">
      <div className="dialog-head">
        <button type="button" className="icon-btn" aria-label="Cerrar" onClick={close}>
          <X size={22} />
        </button>
        <h2 id="nb-title">Foto del cuaderno</h2>
        {!online && <span className="pill pill-warn">Sin conexión</span>}
      </div>
      <div className="dialog-body">
        {!herd.real ? (
          <p className="hint">
            Registre primero sus animales: la lectura busca cada arete en su hato.
          </p>
        ) : (
          <>
            <p className="hint">
              Tómele una foto a la planilla de ordeño, pesaje o reproducción. La IA propone los
              registros y usted marca cuáles guardar. Lo que no se lea con claridad queda para
              registrarlo a mano.
            </p>
            <section className="fsec">
              <label>
                Fecha de la planilla (si las líneas no la traen)
                <input
                  type="date"
                  value={sheetDate}
                  max={iso(today())}
                  onChange={(e) => setSheetDate(e.target.value)}
                />
              </label>
            </section>
            <label
              className={
                busy ? "btn btn-ghost import-pick disabled" : "btn btn-primary import-pick"
              }
            >
              {busy ? (
                <ScanText size={18} aria-hidden="true" />
              ) : (
                <Camera size={18} aria-hidden="true" />
              )}
              {busy ? "Leyendo la hoja…" : result ? "Leer otra foto" : "Tomar o elegir foto"}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                disabled={busy || !online}
                onChange={(e) => void read(e.target.files?.[0])}
              />
            </label>
          </>
        )}

        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}

        {result && (
          <section aria-live="polite">
            {result.entries.length === 0 ? (
              <p className="hint">No se encontraron registros claros en la foto.</p>
            ) : (
              <>
                <div className="nb-defaults">
                  {has("leche") && result.entries.some((e) => e.type === "leche" && !e.shift) && (
                    <label>
                      Turno del ordeño
                      <select value={shift} onChange={(e) => setShift(e.target.value as "Mañana")}>
                        <option>Mañana</option>
                        <option>Tarde</option>
                      </select>
                    </label>
                  )}
                  {has("peso") && (
                    <label>
                      Pesaje con
                      <select
                        value={weighMethod}
                        onChange={(e) => setWeighMethod(e.target.value as "Báscula")}
                      >
                        <option>Báscula</option>
                        <option>Cinta</option>
                        <option>Estimado</option>
                      </select>
                    </label>
                  )}
                  {has("dx") && (
                    <label>
                      Diagnóstico por
                      <select
                        value={dxMethod}
                        onChange={(e) => setDxMethod(e.target.value as "Ecografía")}
                      >
                        <option>Palpación rectal</option>
                        <option>Ecografía</option>
                      </select>
                    </label>
                  )}
                </div>
                <ul className="nb-list">
                  {result.entries.map((e, i) => {
                    const ok = known(e.tag);
                    const warn = ok
                      ? herd.review(e.type, e.tag, dateOf(e), e.type === "peso" ? e.kg : undefined)
                      : null;
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: líneas de la hoja, sin id
                      <li key={i} className={ok ? "" : "nb-off"}>
                        <label>
                          <input
                            type="checkbox"
                            disabled={!ok}
                            checked={Boolean(checked[i]) && ok}
                            onChange={() => setChecked((c) => c.map((v, j) => (j === i ? !v : v)))}
                          />
                          <b className="mono">{e.tag}</b>
                          <span>{describe(e)}</span>
                          <small>{fmtDate(dateOf(e))}</small>
                        </label>
                        <small className="hint">«{e.raw}»</small>
                        {!ok && (
                          <small className="nb-warn">
                            <TriangleAlert size={14} aria-hidden="true" /> Ese arete no está en su
                            hato: revíselo en el cuaderno.
                          </small>
                        )}
                        {warn && (
                          <small className="nb-warn">
                            <TriangleAlert size={14} aria-hidden="true" /> {warn}
                          </small>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {result.unreadable.length > 0 && (
              <details className="nb-unread" open={result.entries.length === 0}>
                <summary>Registre a mano ({result.unreadable.length})</summary>
                <ul>
                  {result.unreadable.map((u, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: líneas de la hoja, sin id
                    <li key={i}>«{u}»</li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
      </div>
      {result && result.entries.length > 0 && (
        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || selected === 0}
            onClick={() => void save()}
          >
            <CheckCircle2 size={18} aria-hidden="true" /> Guardar {selected} registros
          </button>
        </div>
      )}
    </dialog>
  );
}
