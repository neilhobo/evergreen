import cc from "../../styles/ContentCard.module.css";
import PageHeader from "../../widgets/PageHeader";
import SyncDataView from "./SyncDataView";
import { useSyncData } from "./useSyncData";

// Sync Data (dev builds only, super-admin only, under Super Admin in the nav): clones the PROD
// database into this PC's local one through the local API. Everything happens in the page —
// nothing opens over it.
export default function SyncDataPage() {
  const m = useSyncData();
  return (
    <div className={cc.page}>
      <div className={cc.card}>
        <PageHeader title="Sync Data" meta="PROD → Local" />
        <div className={cc.body}>
          <SyncDataView m={m} />
        </div>
      </div>
    </div>
  );
}
