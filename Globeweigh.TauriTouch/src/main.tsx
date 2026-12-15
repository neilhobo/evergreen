import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import CrashGuard from "./components/CrashGuard";
import { installGlobalErrorReporting } from "./crashReport";

// Bundle loaded fine — reset the index.html boot watchdog's retry counter.
sessionStorage.removeItem("bootRetry");

installGlobalErrorReporting();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {/* Outside App so the styles App imports are still loaded when the fallback shows. */}
    <CrashGuard>
      <App />
    </CrashGuard>
  </React.StrictMode>,
);
