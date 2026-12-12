import type { ModuleKey } from "../modules";

/** Color y una frase corta de cada módulo en el menú del celular (mismo estilo de «Anotar»). */
export const MOD_LOOK: Partial<Record<ModuleKey, [string, string]>> = {
  inicio: ["verde", "Cómo va hoy"],
  proyeccion: ["azul", "Lo que viene y modelos"],
  comparacion: ["violeta", "Frente a otras"],
  animales: ["verde", "Su hato"],
  expediente: ["ambar", "La finca"],
  trazabilidad: ["verde", "Bosque"],
  produccion: ["azul", "Leche y peso"],
  reproduccion: ["ambar", "Crías"],
  sanidad: ["rojo", "Vacunas"],
  pasturas: ["verde", "Potreros"],
  economia: ["violeta", "La plata"],
  asistencia: ["azul", "Su técnico"],
  configuracion: ["gris", "Fincas"],
  noticias: ["azul", "Del sector"],
  capacitacion: ["violeta", "Aprender"],
  tienda: ["ambar", "Comprar"],
  comunidad: ["rojo", "Preguntar"],
  compras: ["ambar", "Insumos"],
  ventas: ["violeta", "Entregas"],
  personal: ["azul", "Equipo"],
  activos: ["gris", "Equipos"],
  contabilidad: ["violeta", "Facturas"],
};
