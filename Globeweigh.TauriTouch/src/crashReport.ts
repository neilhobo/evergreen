// Tells the server when a screen hits an error nobody is standing there to see. The touch
// PCs are unattended kiosks: without this a crash is only ever a phone call saying "the
// screen went blank", with nothing to say why. Lands in the API log (TouchAppController).
//
// Best effort throughout — reporting must never be the thing that breaks a screen.
import { apiPost } from "./api/client";
import { getDeviceName } from "./api/touch";

const MAX_REPORTS_PER_LOAD = 5; // a render loop must not flood the log
let sent = 0;

export type ClientErrorKind = "render" | "error" | "unhandledrejection";

export async function reportClientError(kind: ClientErrorKind, error: unknown, extra?: string): Promise<void> {
  if (sent >= MAX_REPORTS_PER_LOAD) return;
  sent += 1;
  try {
    const err = error instanceof Error ? error : null;
    await apiPost<void>("/touch-app/client-error", {
      device: await getDeviceName().catch(() => "unknown"),
      kind,
      message: (err?.message ?? String(error)).slice(0, 500),
      stack: [err?.stack, extra].filter(Boolean).join("\n").slice(0, 4000),
      build: __BUILD_VERSION__,
    });
  } catch {
    // server unreachable — nothing more to do
  }
}

/** Report errors that happen outside React's render (event handlers, timers, promises). */
export function installGlobalErrorReporting(): void {
  window.addEventListener("error", (e) => {
    void reportClientError("error", e.error ?? e.message);
  });
  window.addEventListener("unhandledrejection", (e) => {
    void reportClientError("unhandledrejection", e.reason);
  });
}
