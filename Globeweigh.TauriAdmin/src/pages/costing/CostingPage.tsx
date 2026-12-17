import { useEffect, useState } from "react";
import cc from "../../styles/ContentCard.module.css";
import PageHeader from "../../widgets/PageHeader";
import PageTabs, { PageTab } from "../../widgets/PageTabs";
import CostingPricingPanel from "./CostingPricingPanel";
import CostingFullPanel from "./CostingFullPanel";
import CostingZonesPanel from "../reference-data/CostingZonesPanel";
import ProductCostingPanel from "./ProductCostingPanel";
import { AdminUserDto } from "../../types";
import { getProductCostingAccess } from "../../api/productCosting";

type CostingTab = "costing" | "full" | "make" | "setup";

// The master/detail tab (key "costing") is hidden for now — the matrix view took its place.
// Add { key: "costing", label: "Product Pricing (detail)" } to bring it back.
const PRICING_TAB: PageTab<CostingTab> = { key: "full", label: "Product Pricing" };
const SETUP_TAB: PageTab<CostingTab> = { key: "setup", label: "Zone Setup" };

// Cost to make (what a bag costs to make, against every zone's price) is for office admins
// only: the API says who may see it.
//
// Costing — the hidden detail tab mirrors the WPF CostingPriceListView (product list →
// zone pricing → pricing history); "Zone Setup" is the costing-zones
// add/edit/delete list (same panel as Admin ▸ Data Setup ▸ Costing Zones).
export default function CostingPage(_props: { user: AdminUserDto }) {
  const [tabState, setTab] = useState<CostingTab>("full");
  const [canCost, setCanCost] = useState(false);
  useEffect(() => {
    let cancelled = false;
    getProductCostingAccess()
      .then((a) => {
        if (!cancelled) setCanCost(a.canView);
      })
      .catch(() => {
        // No answer means no tab; the rest of Costing is unaffected.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const tabs: PageTab<CostingTab>[] = canCost
    ? [PRICING_TAB, { key: "make", label: "Cost to make" }, SETUP_TAB]
    : [PRICING_TAB, SETUP_TAB];
  const tab = tabState === "make" && !canCost ? "full" : tabState;

  return (
    <div className={cc.page}>
      <div className={cc.card}>
        <PageHeader
          title="Costing"
        />
        <PageTabs tabs={tabs} active={tab} onChange={setTab} />
        <div className={cc.body}>
          {tab === "costing" ? (
            <CostingPricingPanel />
          ) : tab === "full" ? (
            <CostingFullPanel />
          ) : tab === "make" ? (
            <ProductCostingPanel />
          ) : (
            <div className="po-open-layout" style={{ flex: 1, minHeight: 0 }}>
              {/* A fixed 500px column for the zones grid (the panel is shared with Data
                  Setup, so the width is constrained here), parted from the empty rest of
                  the card by a hairline. */}
              <div
                style={{ width: 500, flex: "none", display: "flex", minHeight: 0, borderRight: "1px solid #e5e7eb" }}
              >
                <CostingZonesPanel />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
