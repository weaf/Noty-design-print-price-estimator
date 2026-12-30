/**
 * Model handoff protocol v1 (postMessage) — receiving side.
 *
 * A print-service sender (brepia_viewer is the first) opens this site in a
 * new window. On load we tell the opener we are ready; the sender answers
 * with the model file; we validate it, load it exactly like an upload and
 * acknowledge. The protocol is documented in the README so other senders
 * can implement it.
 *
 * Security: a handoff is accepted only from the exact allowlisted origin
 * below. Everything else — wrong origin, wrong type/version, unsupported
 * file extension, empty or oversized data — is ignored silently.
 */

import { validatePrintEstimate, type PrintEstimate } from "./print-estimate";

/** The only origin allowed to hand a model to this site. */
export const HANDOFF_ORIGIN = "https://viewer.notydesign.se";

export const HANDOFF_VERSION = 1;

/** Same size limit as a manual upload. */
export const HANDOFF_MAX_BYTES = 100 * 1024 * 1024;

const ACCEPTED_EXTENSIONS = ["stl", "obj", "3mf"];

export interface HandoffModel {
  fileName: string;
  mimeType: string;
  data: ArrayBuffer;
  /** Display name of the model, when the sender provides one. */
  modelName?: string;
  /** Where the model lives at the sender, when provided. */
  sourceUrl?: string;
  /**
   * Validated pre-sliced estimate metadata, when the sender attached it on
   * an exact parameter match. Invalid metadata is dropped here, so the
   * model is simply sliced as usual.
   */
  printEstimate?: PrintEstimate;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * Validate an incoming message event. Returns the handoff when it is a
 * well-formed v1 handoff from the allowlisted origin, otherwise null.
 */
export function parseHandoffMessage(origin: string, data: unknown): HandoffModel | null {
  if (origin !== HANDOFF_ORIGIN) return null;
  if (!isRecord(data)) return null;
  if (data.type !== "brepia:print-service-handoff" || data.version !== HANDOFF_VERSION) return null;

  const file = data.file;
  if (!isRecord(file)) return null;
  const fileName = optionalString(file.name);
  if (!fileName) return null;
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (!ACCEPTED_EXTENSIONS.includes(ext)) return null;
  if (!(file.data instanceof ArrayBuffer)) return null;
  if (file.data.byteLength === 0 || file.data.byteLength > HANDOFF_MAX_BYTES) return null;

  const model = isRecord(data.model) ? data.model : {};
  return {
    fileName,
    mimeType: optionalString(file.mimeType) ?? "application/octet-stream",
    data: file.data,
    modelName: optionalString(model.name),
    sourceUrl: optionalString(model.sourceUrl),
    printEstimate: validatePrintEstimate(data.printEstimate) ?? undefined,
  };
}

/** The slice of `window` the listener needs — narrow so tests can fake it. */
export interface HandoffWindow {
  opener: { postMessage: (message: unknown, targetOrigin: string) => void } | null;
  addEventListener: (type: "message", listener: (event: MessageEvent) => void) => void;
  removeEventListener: (type: "message", listener: (event: MessageEvent) => void) => void;
}

/**
 * Listen for a model handoff. Sends the ready message to the opener (only
 * when there is one; it carries no data, hence targetOrigin "*"), validates
 * incoming handoffs, and acknowledges an accepted one back to the sender's
 * origin. `onHandoff` returns whether the model was taken over; the
 * acknowledgement is sent only then. Returns a cleanup function.
 */
export function installHandoffListener(
  win: HandoffWindow,
  onHandoff: (handoff: HandoffModel) => boolean,
): () => void {
  const listener = (event: MessageEvent) => {
    const handoff = parseHandoffMessage(event.origin, event.data);
    if (!handoff) return;
    if (!onHandoff(handoff)) return;
    const source = event.source as { postMessage?: unknown } | null;
    if (source && typeof source.postMessage === "function") {
      (source.postMessage as (message: unknown, targetOrigin: string) => void).call(
        source,
        { type: "brepia:print-service-received", version: HANDOFF_VERSION },
        event.origin,
      );
    }
  };
  win.addEventListener("message", listener);
  win.opener?.postMessage({ type: "brepia:print-service-ready", version: HANDOFF_VERSION }, "*");
  return () => win.removeEventListener("message", listener);
}
