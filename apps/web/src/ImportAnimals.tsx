import { AnimalCommand, type Species } from "@ganaderia/contracts";
import { uuidv7 } from "@ganaderia/domain";
import { CheckCircle2, Download, FileSpreadsheet, TriangleAlert, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFarms } from "./animals";
import { downloadCsv } from "./kit";
import { todayLocal } from "./labels";
import {
  type ImportField,
  type ImportResult,
  MAX_ROWS,
  TEMPLATE_EXAMPLE,
  TEMPLATE_HEADERS,
  buildImport,
} from "./lib/importAnimals";
import { localdb } from "./lib/localdb";
import { type Cell, parseCsv, readXlsx } from "./lib/xlsx";
import { useApp } from "./state";

const FIELD_LABEL: Record<ImportField, string> = {
  tag: "Arete",
  species: "Especie",
  sex: "Sexo",
  category: "Categoría",
  birth: "Fecha de nacimiento",
  entryDate: "Fecha de entrada",
  reason: "Motivo de entrada",
  origin: "Procedencia",
  mother: "Madre",
  father: "Padre",
  farm: "Finca",
  breed: "Raza",
  notes: "Notas",
};

async function readTable(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return readXlsx(await file.arrayBuffer());
  if (name.endsWith(".csv") || name.endsWith(".txt")) return parseCsv(await file.text());
  if (name.endsWith(".xls"))
    throw new Error("Ese es el formato antiguo de Excel. Ábralo y guárdelo como .xlsx o .csv.");
  throw new Error("Use un archivo de Excel (.xlsx) o CSV.");
}

/**
 * Carga del inventario desde Excel: cada fila pasa por las mismas reglas del registro manual,
 * se muestra lo que tiene errores y se guardan solo las filas válidas, también sin conexión.
 */
export function ImportAnimalsDialog({ onClose }: { onClose(): void }) {
  const { orgId, refresh, syncNow, online, notify } = useApp();
  const farms = useFarms();
  const ref = useRef<HTMLDialogElement>(null);
  const [farmId, setFarmId] = useState("");
  const [species, setSpecies] = useState<Species>("bovino");
  const [fileName, setFileName] = useState("");
  const [table, setTable] = useState<Cell[][] | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    if (!farmId && farms[0]) setFarmId(farms[0].id);
  }, [farms, farmId]);

  // Se recalcula si cambia la finca o la especie por defecto: el resultado depende de ambas.
  useEffect(() => {
    if (!table) return;
    let alive = true;
    void localdb.listAnimals({ orgId, limit: 100_000 }).then((all) => {
      if (!alive) return;
      const existing = all
        .filter((a) => a.status === "activo")
        .map((a) => ({
          id: a.id,
          tag: a.tag,
          species: a.species as Species,
          sex: a.sex as "hembra" | "macho",
        }));
      setResult(
        buildImport(table, {
          today: todayLocal(),
          farms: farms.map((f) => ({ id: f.id, name: f.name })),
          defaultFarmId: farmId,
          defaultSpecies: species,
          existing,
          newId: uuidv7,
        }),
      );
    });
    return () => {
      alive = false;
    };
  }, [table, farmId, species, farms, orgId]);

  function close() {
    ref.current?.close();
    onClose();
  }

  async function pick(file: File | undefined) {
    setError(null);
    setResult(null);
    setTable(null);
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("El archivo pesa más de 10 MB. Divídalo en partes.");
      return;
    }
    setFileName(file.name);
    try {
      const t = await readTable(file);
      if (t.length > MAX_ROWS + 10) {
        setError(`El archivo tiene más de ${MAX_ROWS.toLocaleString("es-CO")} filas. Divídalo.`);
        return;
      }
      setTable(t);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo leer el archivo.");
    }
  }

  const valid = result?.rows.filter((r) => r.payload) ?? [];
  const invalid = result?.rows.filter((r) => !r.payload) ?? [];

  async function save() {
    if (valid.length === 0) return;
    setProgress({ done: 0, total: valid.length });
    let ok = 0;
    const failed: string[] = [];
    for (const r of valid) {
      if (!r.payload) continue;
      const command = AnimalCommand.parse({
        id: uuidv7(),
        type: "animal.register",
        clientTs: new Date().toISOString(),
        payload: r.payload,
      });
      const res = await localdb.enqueueRegister({ orgId, command });
      if (res.ok) ok++;
      else failed.push(`${r.tag}: ${res.message}`);
      setProgress({ done: ok + failed.length, total: valid.length });
    }
    await refresh();
    if (online) void syncNow();
    notify(
      failed.length
        ? `Se guardaron ${ok} animales; ${failed.length} no: ${failed.slice(0, 3).join(" · ")}`
        : `Se guardaron ${ok} animales${online ? ". Enviando al servidor…" : " en este dispositivo. Se enviarán al reconectar."}`,
      failed.length ? "warn" : "ok",
    );
    close();
  }

  return (
    <dialog ref={ref} className="dialog dialog-form" onClose={onClose} aria-labelledby="imp-title">
      <div className="dialog-head">
        <button type="button" className="icon-btn" aria-label="Cerrar" onClick={close}>
          <X size={22} />
        </button>
        <h2 id="imp-title">Importar inventario</h2>
        {!online && <span className="pill pill-warn">Sin conexión</span>}
      </div>

      <div className="dialog-body">
        <p className="import-help">
          Suba su Excel (.xlsx) o CSV con una fila por animal. Columnas obligatorias:{" "}
          <b>Arete, Sexo y Categoría</b>. También se leen Especie, Fecha de nacimiento, Fecha de
          entrada, Motivo, Madre, Padre, Raza, Finca y Notas.
        </p>
        <p>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() =>
              downloadCsv("plantilla-inventario", TEMPLATE_HEADERS, [TEMPLATE_EXAMPLE])
            }
          >
            <Download size={16} aria-hidden="true" /> Descargar plantilla
          </button>
        </p>

        <section className="fsec">
          {farms.length > 1 && (
            <label>
              Finca de destino
              <select value={farmId} onChange={(e) => setFarmId(e.target.value)}>
                {farms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <small className="hint">Si el archivo trae la columna «Finca», manda esa.</small>
            </label>
          )}
          <label>
            Especie si el archivo no la indica
            <select value={species} onChange={(e) => setSpecies(e.target.value as Species)}>
              <option value="bovino">Bovino</option>
              <option value="bufalino">Bufalino</option>
            </select>
          </label>
        </section>

        <label className="btn btn-ghost import-pick">
          <Upload size={18} aria-hidden="true" />
          {fileName ? `Cambiar archivo (${fileName})` : "Elegir archivo"}
          <input
            type="file"
            accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(e) => void pick(e.target.files?.[0])}
          />
        </label>

        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}

        {result && result.missing.length > 0 && (
          <p role="alert" className="form-error">
            {result.headerRow < 0
              ? "No se encontraron los encabezados. La primera fila con datos debe decir Arete, Sexo y Categoría."
              : `Faltan columnas: ${result.missing.map((f) => FIELD_LABEL[f]).join(", ")}.`}
          </p>
        )}

        {result && result.missing.length === 0 && (
          <section aria-live="polite">
            <p className="import-sum">
              <span className="import-ok">
                <CheckCircle2 size={18} aria-hidden="true" /> {valid.length} listos para guardar
              </span>
              {invalid.length > 0 && (
                <span className="import-bad">
                  <TriangleAlert size={18} aria-hidden="true" /> {invalid.length} con errores
                </span>
              )}
            </p>
            {invalid.length > 0 && (
              <div className="table-card import-errors">
                <table>
                  <caption className="sr-only">Filas con errores</caption>
                  <thead>
                    <tr>
                      <th scope="col">Fila</th>
                      <th scope="col">Arete</th>
                      <th scope="col">Qué corregir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invalid.slice(0, 200).map((r) => (
                      <tr key={r.line}>
                        <td className="mono">{r.line}</td>
                        <td className="mono">{r.tag || "—"}</td>
                        <td>{r.errors.join(" ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {invalid.length > 200 && (
                  <p className="hint">Y {invalid.length - 200} filas más con errores.</p>
                )}
              </div>
            )}
            {valid.length > 0 && invalid.length > 0 && (
              <p className="hint">
                Puede guardar ahora las filas válidas y volver a subir el archivo corregido: las ya
                guardadas aparecerán como «ya existe».
              </p>
            )}
          </section>
        )}

        {progress && (
          <p className="hint" aria-live="polite">
            <FileSpreadsheet size={16} aria-hidden="true" /> Guardando {progress.done} de{" "}
            {progress.total}…
          </p>
        )}
      </div>

      <div className="dialog-actions">
        <button type="button" className="btn btn-ghost" onClick={close} disabled={!!progress}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={valid.length === 0 || !!progress}
          onClick={() => void save()}
        >
          {valid.length > 0 ? `Guardar ${valid.length} animales` : "Guardar"}
        </button>
      </div>
    </dialog>
  );
}
