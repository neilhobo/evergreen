import { useState } from "react";
import { AdminUserDto } from "../../types";
import cc from "../../styles/ContentCard.module.css";
import PageHeader from "../../widgets/PageHeader";
import EmailSetupPanel from "./EmailSetupPanel";
import StagingPanel from "./StagingPanel";
import ScaleRelayStylesPanel from "./ScaleRelayStylesPanel";
import OilTanksAccessPanel from "./OilTanksAccessPanel";
import OpenOrdersStylesPanel from "./OpenOrdersStylesPanel";
import LoginHistoryPanel from "./LoginHistoryPanel";
import ReleaseNotesPanel from "./ReleaseNotesPanel";
import IntercomPage from "../intercom/IntercomPage";
import DevicesPage from "../devices/DevicesPage";
import SystemDevicesPage from "../system-devices/SystemDevicesPage";

// Globeweigh-internal setup, super-admin only (the "Globeweigh Admin" nav section).
// Same master/detail shape as the Admin page: a list of views on the left, the selected
// one's panel on the right. Add a view by adding an ITEMS row and a case below.
type View = "release-notes" | "email" | "staging" | "styles" | "order-styles" | "oil-tanks" | "intercom" | "logins" | "devices" | "device-manager";
const ITEMS: { key: View; label: string }[] = [
  // The draft each deploy leaves: reword, set who sees each line, publish — see ReleaseNotesPanel.tsx.
  { key: "release-notes", label: "Release notes" },
  { key: "email", label: "Email Setup" },
  // Features that are built and deployed but not switched on yet — see src/features.tsx.
  { key: "staging", label: "Staging" },
  // How the Live Weight column on Deliveries/Incoming is drawn — see LiveWeightPanel.tsx.
  { key: "styles", label: "Scale/Relay Styles" },
  // How Open Orders marks orders on a Pending load (Grouped / Hatched) — see OpenOrdersStylesPanel.tsx.
  { key: "order-styles", label: "Open Orders Styles" },
  // Which users see the Oil Tanks page — see OilTanksAccessPanel.tsx.
  { key: "oil-tanks", label: "Oil Tanks" },
  // The weighbridge door intercoms: connection, ring log and cameras — pages/intercom.
  { key: "intercom", label: "Intercom" },
  // Every sign-in to TauriAdmin / the mobile app, failed ones and Switch user (dbo.LoginEvent).
  { key: "logins", label: "Login History" },
  // Every device registered on the system, with Remote Connect — pages/system-devices. Still being
  // built out, so dev builds only.
  ...(import.meta.env.DEV ? [{ key: "devices" as const, label: "Devices" }] : []),
  // Mobile-app deployment: the Picking tablets, release APKs and pushes — pages/devices.
  { key: "device-manager", label: "Device Manager" },
];

export default function SuperAdminPage(_props: { user: AdminUserDto }) {
  const [view, setView] = useState<View>(ITEMS[0].key);

  return (
    <div className={cc.page}>
      <div className={cc.card}>
        <PageHeader title="Super Admin" meta={ITEMS.find((i) => i.key === view)?.label} />
        <div className={cc.body}>
          <aside className={`${cc.listCol} ${cc.listColTinted}`} style={{ flexBasis: 170 }}>
            <div className="side-list-title rail">Super Admin</div>
            <ul className="side-list">
              {ITEMS.map((item) => (
                <li
                  key={item.key}
                  className={item.key === view ? "active" : undefined}
                  onClick={() => setView(item.key)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setView(item.key);
                  }}
                >
                  {item.label}
                </li>
              ))}
            </ul>
          </aside>

          {view === "release-notes" && <ReleaseNotesPanel />}
          {view === "email" && <EmailSetupPanel />}
          {view === "staging" && <StagingPanel />}
          {view === "styles" && <ScaleRelayStylesPanel />}
          {view === "order-styles" && <OpenOrdersStylesPanel />}
          {view === "oil-tanks" && <OilTanksAccessPanel />}
          {view === "intercom" && <IntercomPage embedded />}
          {view === "logins" && <LoginHistoryPanel />}
          {view === "devices" && <SystemDevicesPage />}
          {view === "device-manager" && <DevicesPage />}
        </div>
      </div>
    </div>
  );
}
