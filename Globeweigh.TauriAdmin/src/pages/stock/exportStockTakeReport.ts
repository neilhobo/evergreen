import type { StockTakeReport, StockTakeReportRow } from "../../api/stock";
import { fmtDateTime } from "../../format";
import { saveBlob } from "../sage-link/saveBlob";

// The stock take report as a styled .xlsx: a short heading block, then one line per
// product (in the order the panel shows them) and a totals line. exceljs is lazy-loaded.
export async function exportStockTakeReport(report: StockTakeReport, rows: StockTakeReportRow[]): Promise<boolean> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`Stock Take ${report.id}`);

  ws.addRow([`Stock Take #${report.id} Report - ${report.locationName ?? ""}`]).font = { bold: true, size: 14 };
  ws.addRow([
    `${report.createdBy ? `Counted by ${report.createdBy}, ` : ""}created ${fmtDateTime(report.dateCreated)}` +
      (report.dateMadeCurrentStock ? `, made current ${fmtDateTime(report.dateMadeCurrentStock)}` : ""),
  ]);
  if (report.isEstimated)
    ws.addRow(["System Before is rebuilt from the earlier stock takes, transfers and pallet dates."]);
  ws.addRow([]);

  const header = ws.addRow(["Evergreen Code", "Product", "Size", "UPP", "System Before", "Counted", "Difference", "Note"]);
  header.font = { bold: true };
  header.alignment = { horizontal: "center" };
  const headerRow = header.number;

  for (const r of rows)
    ws.addRow([
      r.gtin ?? "",
      r.description ?? `#${r.productId}`,
      r.size,
      r.upp,
      r.systemBefore,
      r.counted,
      r.counted - r.systemBefore,
      r.notCounted ? "Not counted, set to 0" : "",
    ]);

  const sum = (f: (r: StockTakeReportRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const total = ws.addRow([
    "",
    `Total, ${rows.length} products`,
    "",
    "",
    sum((r) => r.systemBefore),
    sum((r) => r.counted),
    sum((r) => r.counted - r.systemBefore),
    "",
  ]);
  total.font = { bold: true };

  ws.getColumn(7).numFmt = "+#,##0;-#,##0;0";
  [16, 44, 8, 8, 15, 11, 12, 24].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.views = [{ state: "frozen", ySplit: headerRow }];

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  return saveBlob(blob, `Stock Take ${report.id} Report.xlsx`, "xlsx");
}
