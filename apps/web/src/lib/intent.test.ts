import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { requestIntent, takeIntent, takePrefill } from "./intent";

describe("intención con datos para el formulario", () => {
  // Sin navegador: basta con algo que reciba el evento.
  beforeAll(() => vi.stubGlobal("window", new EventTarget()));
  afterEach(() => vi.useRealTimers());

  it("el arete llega una sola vez al próximo formulario", () => {
    requestIntent("produccion", "ordeno", { tag: "V-23" });
    expect(takeIntent("produccion")).toBe("ordeno");
    expect(takePrefill()).toEqual({ tag: "V-23" });
    expect(takePrefill()).toEqual({});
  });

  it("vence si el formulario no se abre pronto", () => {
    vi.useFakeTimers();
    requestIntent("sanidad", "evento", { sujeto: "V-9" });
    vi.advanceTimersByTime(20_000);
    expect(takePrefill()).toEqual({});
  });

  it("sin datos no deja nada para llenar", () => {
    requestIntent("produccion", "peso");
    expect(takePrefill()).toEqual({});
  });
});
