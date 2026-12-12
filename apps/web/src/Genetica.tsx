import { Dna, Snowflake } from "lucide-react";
import { useMemo, useState } from "react";
import { AnimalTag } from "./AnimalPeek";
import {
  type AlertItem,
  Alerts,
  Badge,
  type Col,
  DataTable,
  FormDialog,
  Panel,
  Progress,
  Stat,
  type Tone,
  ago,
  fmtDate,
  iso,
  num,
  today,
  useStore,
} from "./kit";
import {
  type GenItem,
  type GenMov,
  type Recarga,
  type RepLike,
  type Termo,
  fertilityBySire,
  stockOf,
  termoStatus,
} from "./lib/genetics";
import { useApp } from "./state";

const uid = () => crypto.randomUUID();

// Ejemplo solo para la cuenta demostrativa; las cuentas reales empiezan vacías.
const DEMO_TERMOS: Termo[] = [
  { id: "t-demo-1", nombre: "Termo 35 L", ubicacion: "Oficina", cadaDias: 60, recarga: ago(52) },
];
const DEMO_ITEMS: GenItem[] = [
  {
    id: "g-demo-1",
    tipo: "Pajilla",
    codigo: "GYR-7741",
    origen: "Zeus",
    raza: "Gyr lechero",
    especie: "bovino",
    presentacion: "Convencional",
    termoId: "t-demo-1",
    canastilla: "1",
    proveedor: "Central de inseminación",
  },
  {
    id: "g-demo-2",
    tipo: "Pajilla",
    codigo: "HO-221",
    origen: "Atlas",
    raza: "Holstein",
    especie: "bovino",
    presentacion: "Sexado hembra",
    termoId: "t-demo-1",
    canastilla: "2",
    proveedor: "Central de inseminación",
  },
  {
    id: "g-demo-3",
    tipo: "Embrión",
    codigo: "EMB-31",
    origen: "Luna × Zeus",
    raza: "Girolando",
    especie: "bovino",
    presentacion: "Congelado",
    termoId: "t-demo-1",
    canastilla: "3",
    proveedor: "Laboratorio de embriones",
  },
];
const DEMO_MOVS: GenMov[] = [
  { id: "m-demo-1", itemId: "g-demo-1", fecha: ago(90), tipo: "Entrada", cantidad: 15 },
  { id: "m-demo-2", itemId: "g-demo-2", fecha: ago(60), tipo: "Entrada", cantidad: 10 },
  { id: "m-demo-3", itemId: "g-demo-3", fecha: ago(40), tipo: "Entrada", cantidad: 4 },
  {
    id: "m-demo-4",
    itemId: "g-demo-1",
    fecha: ago(20),
    tipo: "Uso",
    cantidad: 1,
    animal: "BOV-001",
  },
  {
    id: "m-demo-5",
    itemId: "g-demo-2",
    fecha: ago(8),
    tipo: "Uso",
    cantidad: 1,
    animal: "BOV-007",
  },
];

export type GeneticBank = ReturnType<typeof useGeneticBank>;

/** Estado del banco genético; lo comparte Reproducción para descontar al registrar un servicio. */
export function useGeneticBank() {
  const [termos, addTermo, resetT] = useStore<Termo>("gen-termos", DEMO_TERMOS);
  const [recargas, addRecarga, resetR] = useStore<Recarga>("gen-recargas", []);
  const [items, addItem, resetI] = useStore<GenItem>("gen-items", DEMO_ITEMS);
  const [movs, addMov, resetM] = useStore<GenMov>("gen-movs", DEMO_MOVS);
  const stock = useMemo(() => stockOf(movs), [movs]);
  return {
    termos,
    recargas,
    items,
    movs,
    stock,
    addTermo,
    addRecarga,
    addItem,
    addMov,
    reset() {
      resetT();
      resetR();
      resetI();
      resetM();
    },
  };
}

/** Etiqueta única de cada ítem en los formularios (los selectores trabajan con texto). */
export const itemLabel = (i: GenItem, disp?: number) =>
  `${i.tipo} ${i.codigo} · ${i.origen}${disp === undefined ? "" : ` (${num(disp, 0)} disp.)`}`;
const termoLabel = (t: Termo) => `${t.nombre} · ${t.ubicacion}`;

const PRESENTACIONES = [
  "Convencional",
  "Sexado hembra",
  "Sexado macho",
  "Embrión congelado",
  "Embrión fresco",
];

export function BancoGenetico(props: { bank: GeneticBank; events: RepLike[] }) {
  const { bank } = props;
  const { notify } = useApp();
  const [open, setOpen] = useState<"entrada" | "termo" | "salida" | null>(null);
  const hoy = iso(today());
  const termoName = (id: string) => bank.termos.find((t) => t.id === id)?.nombre ?? "—";
  const disp = (id: string) => bank.stock.get(id) ?? 0;

  const pajillas = bank.items
    .filter((i) => i.tipo === "Pajilla")
    .reduce((s, i) => s + disp(i.id), 0);
  const embriones = bank.items
    .filter((i) => i.tipo === "Embrión")
    .reduce((s, i) => s + disp(i.id), 0);
  const toros = new Set(
    bank.items.filter((i) => i.tipo === "Pajilla" && disp(i.id) > 0).map((i) => i.origen),
  ).size;
  const status = bank.termos.map((t) => termoStatus(t, bank.recargas, hoy));
  const vencidos = status.filter((s) => s.tone === "rojo");
  const fert = useMemo(() => fertilityBySire(props.events), [props.events]);

  const recargar = (t: Termo) => {
    bank.addRecarga({ termoId: t.id, fecha: hoy });
    notify(`Recarga de ${t.nombre} registrada hoy.`, "ok");
  };

  const alerts: AlertItem[] = [
    ...status
      .filter((s) => s.tone !== "verde")
      .map((s) => ({
        tone: s.tone as Tone,
        title: `${s.termo.nombre} · ${s.faltan < 0 ? `recarga vencida hace ${-s.faltan} días` : `recargar en ${s.faltan} días`}`,
        text: `Última recarga ${fmtDate(s.ultima)}. Revise el nivel de nitrógeno: sin él se pierde todo el material.`,
        action: { label: "Recargado hoy", run: () => recargar(s.termo) },
      })),
    ...bank.items
      .filter((i) => disp(i.id) > 0 && disp(i.id) <= 2)
      .map((i) => ({
        tone: "ambar" as Tone,
        title: `${i.origen} · quedan ${disp(i.id)}`,
        text: `${i.tipo} ${i.codigo} en ${termoName(i.termoId)}, canastilla ${i.canastilla}.`,
      })),
  ];

  const cols: Col<GenItem>[] = [
    {
      key: "t",
      label: "Tipo",
      sort: (i) => i.tipo,
      render: (i) => <Badge tone={i.tipo === "Pajilla" ? "azul" : "violeta"}>{i.tipo}</Badge>,
    },
    {
      key: "o",
      label: "Toro u origen",
      sort: (i) => i.origen,
      render: (i) => (
        <>
          <b>{i.origen}</b>
          <br />
          <small className="hint">
            <span className="mono">{i.codigo}</span> · {i.raza} · {i.presentacion}
          </small>
        </>
      ),
    },
    {
      key: "u",
      label: "Ubicación",
      sort: (i) => `${termoName(i.termoId)} ${i.canastilla}`,
      render: (i) => `${termoName(i.termoId)} · canastilla ${i.canastilla}`,
    },
    {
      key: "d",
      label: "Disponibles",
      align: "right",
      sort: (i) => disp(i.id),
      render: (i) => <b>{num(disp(i.id), 0)}</b>,
    },
  ];

  const movCols: Col<GenMov>[] = [
    { key: "f", label: "Fecha", sort: (m) => m.fecha, render: (m) => fmtDate(m.fecha) },
    {
      key: "k",
      label: "Movimiento",
      render: (m) => (
        <Badge tone={m.tipo === "Entrada" ? "verde" : m.tipo === "Uso" ? "azul" : "rojo"}>
          {m.tipo}
        </Badge>
      ),
    },
    {
      key: "i",
      label: "Material",
      render: (m) => {
        const i = bank.items.find((x) => x.id === m.itemId);
        return i ? itemLabel(i) : "—";
      },
    },
    { key: "c", label: "Cantidad", align: "right", render: (m) => num(m.cantidad, 0) },
    {
      key: "a",
      label: "Hembra",
      render: (m) => (m.animal ? <AnimalTag tag={m.animal} /> : "—"),
    },
  ];

  const fertCols: Col<(typeof fert)[number]>[] = [
    { key: "t", label: "Toro o pajilla", sort: (f) => f.toro, render: (f) => <b>{f.toro}</b> },
    {
      key: "s",
      label: "Servicios",
      align: "right",
      sort: (f) => f.servicios,
      render: (f) => f.servicios,
    },
    {
      key: "d",
      label: "Con diagnóstico",
      align: "right",
      sort: (f) => f.diagnosticados,
      render: (f) => f.diagnosticados,
    },
    {
      key: "c",
      label: "Concepción",
      align: "right",
      sort: (f) => f.concepcion ?? -1,
      render: (f) =>
        f.concepcion === null ? (
          <span className="hint">sin diagnóstico</span>
        ) : (
          <Badge tone={f.concepcion >= 50 ? "verde" : f.concepcion >= 35 ? "ambar" : "rojo"}>
            {num(f.concepcion)} %
          </Badge>
        ),
    },
  ];

  function saveEntrada(v: Record<string, string>) {
    const termo = bank.termos.find((t) => termoLabel(t) === v.termo);
    const cantidad = Number(v.cantidad);
    if (!termo) return notify("Primero registre el termo donde se guarda.", "warn");
    if (!(cantidad > 0)) return notify("La cantidad debe ser mayor que cero.", "warn");
    const codigo = (v.codigo ?? "").trim().toUpperCase();
    const tipo = v.tipo === "Embrión" ? "Embrión" : "Pajilla";
    // La misma pajilla en el mismo termo suma existencias; no se duplica en el catálogo.
    let item = bank.items.find(
      (i) => i.tipo === tipo && i.codigo === codigo && i.termoId === termo.id,
    );
    if (!item) {
      item = {
        id: uid(),
        tipo,
        codigo,
        origen: (v.origen ?? "").trim(),
        raza: (v.raza ?? "").trim(),
        especie: v.especie === "Bufalino" ? "bufalino" : "bovino",
        presentacion: v.presentacion ?? "Convencional",
        termoId: termo.id,
        canastilla: (v.canastilla ?? "").trim(),
        proveedor: (v.proveedor ?? "").trim(),
      };
      bank.addItem(item);
    }
    bank.addMov({
      id: uid(),
      itemId: item.id,
      fecha: v.fecha ?? hoy,
      tipo: "Entrada",
      cantidad,
      ...(v.proveedor?.trim() ? { nota: `Proveedor: ${v.proveedor.trim()}` } : {}),
    });
    setOpen(null);
    notify(
      `${num(cantidad, 0)} ${tipo === "Pajilla" ? "pajillas" : "embriones"} de ${item.origen} en el banco.`,
      "ok",
    );
  }

  function saveTermo(v: Record<string, string>) {
    const cadaDias = Math.round(Number(v.cadaDias));
    if (!(cadaDias > 0)) return notify("Indique cada cuántos días se recarga.", "warn");
    bank.addTermo({
      id: uid(),
      nombre: (v.nombre ?? "").trim(),
      ubicacion: (v.ubicacion ?? "").trim(),
      cadaDias,
      recarga: v.recarga ?? hoy,
    });
    setOpen(null);
    notify("Termo registrado.", "ok");
  }

  function saveSalida(v: Record<string, string>) {
    const item = bank.items.find((i) => itemLabel(i, disp(i.id)) === v.item);
    const cantidad = Number(v.cantidad);
    if (!item) return notify("Elija el material.", "warn");
    if (!(cantidad > 0)) return notify("La cantidad debe ser mayor que cero.", "warn");
    if (cantidad > disp(item.id))
      return notify(`Solo hay ${num(disp(item.id), 0)} disponibles de ${item.origen}.`, "warn");
    bank.addMov({
      id: uid(),
      itemId: item.id,
      fecha: v.fecha ?? hoy,
      tipo: v.tipo === "Descarte" ? "Descarte" : "Uso",
      cantidad,
      ...(v.animal?.trim() ? { animal: v.animal.trim().toUpperCase() } : {}),
      ...(v.nota?.trim() ? { nota: v.nota.trim() } : {}),
    });
    setOpen(null);
    notify("Salida registrada.", "ok");
  }

  const conStock = bank.items.filter((i) => disp(i.id) > 0);

  return (
    <>
      <div className="gen-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen("entrada")}>
          Entrada de material
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={conStock.length === 0}
          onClick={() => setOpen("salida")}
        >
          Uso o descarte
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen("termo")}>
          Nuevo termo
        </button>
      </div>

      <div className="kit-stats">
        <Stat
          tone="azul"
          icon={<Dna size={18} />}
          label="Pajillas disponibles"
          value={num(pajillas, 0)}
          meta={`${toros} toros`}
        />
        <Stat tone="violeta" label="Embriones disponibles" value={num(embriones, 0)} />
        <Stat
          tone={vencidos.length ? "rojo" : "verde"}
          icon={<Snowflake size={18} />}
          label="Termos"
          value={bank.termos.length}
          meta={vencidos.length ? `${vencidos.length} con recarga vencida` : "Recargas al día"}
        />
        <Stat
          tone="ambar"
          label="Usadas en 90 días"
          value={num(
            bank.movs
              .filter((m) => m.tipo === "Uso" && m.fecha >= ago(90))
              .reduce((s, m) => s + m.cantidad, 0),
            0,
          )}
        />
      </div>

      <div className="kit-grid2">
        <Panel title="Atención" sub="Nitrógeno y material por agotarse">
          <Alerts items={alerts} empty="Termos al día y material suficiente." />
        </Panel>
        <Panel title="Termos de nitrógeno" sub="Próxima recarga según el intervalo del fabricante">
          {status.length === 0 ? (
            <p className="hint">Registre el termo donde guarda pajillas y embriones.</p>
          ) : (
            <ul className="gen-termos">
              {status.map((s) => (
                <li key={s.termo.id}>
                  <Progress
                    value={Math.max(0, s.termo.cadaDias - s.faltan)}
                    max={s.termo.cadaDias}
                    tone={s.tone}
                    label={`${s.termo.nombre} · ${s.termo.ubicacion}`}
                    right={
                      s.faltan < 0
                        ? `vencida ${fmtDate(s.proxima)}`
                        : `recargar ${fmtDate(s.proxima)}`
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => recargar(s.termo)}
                  >
                    Recargado hoy
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Existencias" sub="Pajillas y embriones por termo y canastilla" wide>
        <DataTable
          cols={cols}
          rows={bank.items}
          search={(i) => `${i.codigo} ${i.origen} ${i.raza} ${i.presentacion}`}
          placeholder="Buscar toro, código o raza"
          empty="Aún no hay material en el banco."
        />
      </Panel>

      <div className="kit-grid2">
        <Panel
          title="Concepción por toro"
          sub="Servicios con diagnóstico posterior de la misma hembra"
        >
          <DataTable
            cols={fertCols}
            rows={fert}
            empty="Registre servicios y diagnósticos para ver la concepción."
          />
        </Panel>
        <Panel title="Movimientos" sub="Entradas, usos y descartes">
          <DataTable
            cols={movCols}
            rows={[...bank.movs].sort((a, b) => (a.fecha < b.fecha ? 1 : -1))}
            empty="Sin movimientos."
            pageSize={8}
          />
        </Panel>
      </div>

      {open === "entrada" && (
        <FormDialog
          open
          title="Entrada al banco genético"
          sub="Si la pajilla ya existe en ese termo, se suman las unidades."
          fields={[
            { name: "tipo", label: "Tipo", type: "select", options: ["Pajilla", "Embrión"] },
            {
              name: "codigo",
              label: "Código de la pajilla o pajuela",
              type: "text",
              spokenAsTag: true,
              placeholder: "Ej. GYR-7741",
            },
            {
              name: "origen",
              label: "Toro (o donante × toro del embrión)",
              type: "text",
              placeholder: "Ej. Zeus",
            },
            { name: "raza", label: "Raza", type: "text", required: false },
            { name: "especie", label: "Especie", type: "select", options: ["Bovino", "Bufalino"] },
            {
              name: "presentacion",
              label: "Presentación",
              type: "select",
              options: PRESENTACIONES,
            },
            {
              name: "termo",
              label: "Termo",
              type: "select",
              options: bank.termos.length
                ? bank.termos.map(termoLabel)
                : ["Registre primero un termo"],
            },
            {
              name: "canastilla",
              label: "Canastilla o gobelete",
              type: "text",
              placeholder: "Ej. 2",
            },
            { name: "cantidad", label: "Unidades", type: "number", step: "1" },
            { name: "fecha", label: "Fecha de entrada", type: "date" },
            { name: "proveedor", label: "Proveedor", type: "text", required: false },
          ]}
          onSubmit={saveEntrada}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "termo" && (
        <FormDialog
          open
          title="Nuevo termo de nitrógeno"
          fields={[
            { name: "nombre", label: "Nombre", type: "text", placeholder: "Ej. Termo 35 L" },
            { name: "ubicacion", label: "Dónde está", type: "text", placeholder: "Ej. Oficina" },
            {
              name: "cadaDias",
              label: "Recargar cada (días)",
              type: "number",
              step: "1",
              help: "Según el fabricante y el uso. Revise el nivel con la regla cada semana.",
            },
            { name: "recarga", label: "Última recarga", type: "date" },
          ]}
          onSubmit={saveTermo}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "salida" && (
        <FormDialog
          open
          title="Uso o descarte"
          sub="Los servicios de IA y las transferencias que registre en Reproducción descuentan solos."
          fields={[
            {
              name: "item",
              label: "Material",
              type: "select",
              options: conStock.map((i) => itemLabel(i, disp(i.id))),
            },
            { name: "tipo", label: "Movimiento", type: "select", options: ["Uso", "Descarte"] },
            { name: "cantidad", label: "Unidades", type: "number", step: "1", value: "1" },
            { name: "fecha", label: "Fecha", type: "date" },
            {
              name: "animal",
              label: "Hembra (si es uso)",
              type: "text",
              spokenAsTag: true,
              required: false,
            },
            { name: "nota", label: "Motivo u observación", type: "textarea", required: false },
          ]}
          onSubmit={saveSalida}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
