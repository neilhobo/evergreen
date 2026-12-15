import { Component, ErrorInfo, ReactNode } from "react";
import { reportClientError } from "../crashReport";

// Root error boundary. Without one, React answers any error thrown while rendering by
// unmounting the WHOLE app — leaving just the page background, a blank navy screen that
// stays blank until someone refreshes it by hand. On an unattended kiosk that is the worst
// outcome, so instead: say what is happening, tell the server why, and reload by itself.
//
// The reload deliberately does NOT resume the open module (see resumeAfterRefresh): if that
// module is what crashed, going straight back into it would just crash again.

const QUICK_RELOAD_SECONDS = 5;
const SLOW_RELOAD_SECONDS = 60;
const CRASH_WINDOW_MS = 5 * 60 * 1000;
const QUICK_RELOADS_PER_WINDOW = 3;
const CRASHES_KEY = "touchCrashTimes";

// Crashing straight after every reload means the fault is still there (bad data on the
// server, say). Keep retrying — nobody is coming to press a button — but slow down so the
// screen is not strobing, and the message stays readable.
function nextReloadDelay(): number {
  try {
    const now = Date.now();
    const recent = (JSON.parse(sessionStorage.getItem(CRASHES_KEY) || "[]") as number[])
      .filter((t) => now - t < CRASH_WINDOW_MS);
    recent.push(now);
    sessionStorage.setItem(CRASHES_KEY, JSON.stringify(recent));
    return recent.length > QUICK_RELOADS_PER_WINDOW ? SLOW_RELOAD_SECONDS : QUICK_RELOAD_SECONDS;
  } catch {
    return QUICK_RELOAD_SECONDS;
  }
}

// Same cache-busting navigation as UiRefreshPill: location.reload() can re-serve a
// heuristically cached page in WebView2.
function reloadNow() {
  window.location.replace(`index.html?c=${Date.now()}`);
}

interface State {
  error: Error | null;
  seconds: number;
}

export default class CrashGuard extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, seconds: 0 };
  private timer: number | undefined;

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void reportClientError("render", error, info.componentStack ?? undefined);
    this.setState({ seconds: nextReloadDelay() });
    this.timer = window.setInterval(() => {
      this.setState((s) => {
        if (s.seconds <= 1) {
          window.clearInterval(this.timer);
          reloadNow();
        }
        return { seconds: s.seconds - 1 };
      });
    }, 1000);
  }

  componentWillUnmount() {
    window.clearInterval(this.timer);
  }

  render() {
    const { error, seconds } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="tt-app">
        <div className="tt-body">
          <div className="tt-center">
            <div className="tt-h2">This screen hit a problem</div>
            <div className="tt-note">
              {seconds > 0 ? `Restarting in ${seconds} seconds…` : "Restarting…"}
            </div>
            <button className="tt-btn tt-primary" onClick={reloadNow}>Restart now</button>
            <div className="tt-note" style={{ fontSize: 12, maxWidth: 720, textAlign: "center" }}>
              {error.message}
            </div>
          </div>
        </div>
      </div>
    );
  }
}
