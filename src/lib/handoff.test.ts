import { describe, expect, test } from "bun:test";
import {
  HANDOFF_MAX_BYTES,
  HANDOFF_ORIGIN,
  installHandoffListener,
  parseHandoffMessage,
  type HandoffModel,
  type HandoffWindow,
} from "./handoff";
import { parseMeshFile } from "./mesh";

const objText = [
  "v 0 0 0",
  "v 10 0 0",
  "v 0 10 0",
  "v 0 0 10",
  "f 1 2 3",
  "f 1 2 4",
  "f 1 3 4",
  "f 2 3 4",
].join("\n");

function handoffMessage(overrides: Record<string, unknown> = {}) {
  return {
    type: "brepia:print-service-handoff",
    version: 1,
    file: {
      name: "snake.3mf",
      mimeType: "model/3mf",
      data: new TextEncoder().encode(objText).buffer as ArrayBuffer,
    },
    model: { name: "Flexible snake", sourceUrl: "https://viewer.notydesign.se/model/snake" },
    ...overrides,
  };
}

describe("parseHandoffMessage", () => {
  test("accepts a well-formed handoff from the allowlisted origin", () => {
    const parsed = parseHandoffMessage(HANDOFF_ORIGIN, handoffMessage());
    expect(parsed?.fileName).toBe("snake.3mf");
    expect(parsed?.mimeType).toBe("model/3mf");
    expect(parsed?.modelName).toBe("Flexible snake");
    expect(parsed?.data.byteLength).toBeGreaterThan(0);
  });

  test("rejects any other origin, including lookalikes", () => {
    for (const origin of [
      "https://evil.example",
      "https://viewer.notydesign.se.evil.example",
      "http://viewer.notydesign.se",
      "https://notydesign.se",
      "",
      "null",
    ]) {
      expect(parseHandoffMessage(origin, handoffMessage())).toBeNull();
    }
  });

  test("rejects wrong type or version", () => {
    expect(parseHandoffMessage(HANDOFF_ORIGIN, handoffMessage({ type: "other" }))).toBeNull();
    expect(parseHandoffMessage(HANDOFF_ORIGIN, handoffMessage({ version: 2 }))).toBeNull();
    expect(parseHandoffMessage(HANDOFF_ORIGIN, null)).toBeNull();
    expect(parseHandoffMessage(HANDOFF_ORIGIN, "brepia:print-service-handoff")).toBeNull();
  });

  test("rejects unsupported extensions, empty and oversized data, non-ArrayBuffer data", () => {
    const withFile = (file: Record<string, unknown>) => handoffMessage({ file });
    const data = new ArrayBuffer(16);
    expect(parseHandoffMessage(HANDOFF_ORIGIN, withFile({ name: "model.exe", data }))).toBeNull();
    expect(parseHandoffMessage(HANDOFF_ORIGIN, withFile({ name: "model", data }))).toBeNull();
    expect(parseHandoffMessage(HANDOFF_ORIGIN, withFile({ name: "model.stl", data: new ArrayBuffer(0) }))).toBeNull();
    expect(
      parseHandoffMessage(HANDOFF_ORIGIN, withFile({ name: "model.stl", data: new ArrayBuffer(HANDOFF_MAX_BYTES + 1) })),
    ).toBeNull();
    expect(parseHandoffMessage(HANDOFF_ORIGIN, withFile({ name: "model.stl", data: new Uint8Array(16) }))).toBeNull();
    expect(parseHandoffMessage(HANDOFF_ORIGIN, withFile({ name: "model.STL", data }))).not.toBeNull();
    expect(parseHandoffMessage(HANDOFF_ORIGIN, withFile({ name: "model.obj", data }))).not.toBeNull();
  });

  test("model metadata is optional", () => {
    const parsed = parseHandoffMessage(HANDOFF_ORIGIN, handoffMessage({ model: undefined }));
    expect(parsed?.modelName).toBeUndefined();
    expect(parsed?.sourceUrl).toBeUndefined();
  });
});

function fakeWindow(opener: HandoffWindow["opener"]) {
  const listeners = new Set<(event: MessageEvent) => void>();
  const win: HandoffWindow = {
    opener,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  const dispatch = (event: {
    origin: string;
    data: unknown;
    source?: { postMessage: (message: unknown, origin: string) => void };
  }) => {
    for (const listener of listeners) listener(event as unknown as MessageEvent);
  };
  return { win, dispatch, listenerCount: () => listeners.size };
}

describe("installHandoffListener", () => {
  test("sends ready to the opener only when there is one", () => {
    const sent: Array<[unknown, string]> = [];
    const withOpener = fakeWindow({ postMessage: (message, origin) => sent.push([message, origin]) });
    installHandoffListener(withOpener.win, () => true);
    expect(sent).toEqual([[{ type: "brepia:print-service-ready", version: 1 }, "*"]]);

    const withoutOpener = fakeWindow(null);
    expect(() => installHandoffListener(withoutOpener.win, () => true)).not.toThrow();
  });

  test("a valid handoff loads the model and is acknowledged to the sender origin", () => {
    const { win, dispatch } = fakeWindow(null);
    const received: HandoffModel[] = [];
    const acks: Array<[unknown, string]> = [];
    installHandoffListener(win, (handoff) => {
      // The same parse path an upload takes.
      const mesh = parseMeshFile("tetra.obj", handoff.data);
      expect(mesh.positions.length).toBeGreaterThan(0);
      received.push(handoff);
      return true;
    });
    dispatch({
      origin: HANDOFF_ORIGIN,
      data: handoffMessage(),
      source: { postMessage: (message: unknown, origin: string) => acks.push([message, origin]) },
    });
    expect(received).toHaveLength(1);
    expect(received[0].modelName).toBe("Flexible snake");
    expect(acks).toEqual([[{ type: "brepia:print-service-received", version: 1 }, HANDOFF_ORIGIN]]);
  });

  test("wrong-origin messages never reach the callback and get no ack", () => {
    const { win, dispatch } = fakeWindow(null);
    let calls = 0;
    const acks: unknown[] = [];
    installHandoffListener(win, () => {
      calls += 1;
      return true;
    });
    dispatch({
      origin: "https://evil.example",
      data: handoffMessage(),
      source: { postMessage: (message: unknown) => acks.push(message) },
    });
    expect(calls).toBe(0);
    expect(acks).toHaveLength(0);
  });

  test("no ack when the model is not taken over; cleanup removes the listener", () => {
    const { win, dispatch, listenerCount } = fakeWindow(null);
    const acks: unknown[] = [];
    const cleanup = installHandoffListener(win, () => false);
    dispatch({
      origin: HANDOFF_ORIGIN,
      data: handoffMessage(),
      source: { postMessage: (message: unknown) => acks.push(message) },
    });
    expect(acks).toHaveLength(0);
    cleanup();
    expect(listenerCount()).toBe(0);
  });
});
