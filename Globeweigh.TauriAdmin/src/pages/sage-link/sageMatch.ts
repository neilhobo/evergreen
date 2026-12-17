// Finds the Sage products most like an Evergreen product, for Sage Link > Products.
//
// The two systems describe the same thing differently. Evergreen holds a name plus separate
// size and bags-per-pallet fields ("Multi-Purpose Compost", 40, 100); Sage puts it all in one
// line ("40 Litre Multi Purpose Compost @ 100 per Pallet") and abbreviates freely ("40L MPC").
// So the match reads the size and pallet quantity out of the Sage line, compares the names
// word by word with the abbreviations opened up, and scores the three together.

export interface MatchProduct {
  description: string | null;
  size: number | null;
  upp: number | null;
}

export interface MatchStock {
  stockCode: string;
  description: string | null;
  inactive: boolean;
}

export interface SageMatch<S extends MatchStock> {
  stock: S;
  /** 0..1, higher is closer. */
  score: number;
  sameSize: boolean;
  samePalletQty: boolean;
}

const UNITS = new Set(["l", "ltr", "ltrs", "litre", "litres", "liter", "lt"]);
const NOISE = new Set(["per", "pallet", "pallets", "bag", "bags", "bale", "bales", "and", "the", "for", "no", "of", "at", "upp", "b", "p", "n"]);
// What the office types in Sage for a longer name.
const ABBREVIATIONS: Record<string, string[]> = {
  mpc: ["multi", "purpose", "compost"],
  comp: ["compost"],
  ts: ["top", "soil"],
  topsoil: ["top", "soil"],
  gb: ["grow", "bag"],
  growbag: ["grow", "bag"],
  growbags: ["grow", "bag"],
  eric: ["ericaceous"],
  ji: ["john", "innes"],
  pf: ["peat", "free"],
  greendays: ["greenday"],
  multipurpose: ["multi", "purpose"],
};

function words(text: string): string[] {
  const out: string[] = [];
  const cleaned = text
    .toLowerCase()
    .replace(/['’]/g, "")
    // "40l", "25ltr" -> the number and the unit apart, so the unit can be dropped
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/[^a-z0-9]+/g, " ");
  for (const raw of cleaned.split(" ")) {
    // Numbers are sizes and pallet quantities, compared on their own, except a single digit,
    // which is part of the name: "John Innes No. 1" is not "No. 2".
    if (!raw || UNITS.has(raw) || NOISE.has(raw) || /^\d{2,}$/.test(raw)) continue;
    const expanded = ABBREVIATIONS[raw];
    if (expanded) {
      out.push(...expanded);
      continue;
    }
    // plural -> singular, so "bags"/"bag" and "planters"/"planter" meet
    out.push(raw.length > 3 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw);
  }
  return [...new Set(out)];
}

/** "40 Litre Multi Purpose Compost @ 100 per Pallet" -> name words, 40, 100. */
function readSage(description: string): { name: string[]; size: number | null; upp: number | null } {
  const at = description.indexOf("@");
  const namePart = at >= 0 ? description.slice(0, at) : description;
  const palletPart = at >= 0 ? description.slice(at + 1) : "";
  const size = /(\d+(?:\.\d+)?)\s*(?:l|ltr|ltrs|litre|litres|liter|lt)\b/i.exec(namePart);
  const upp = /(\d+)/.exec(palletPart);
  return { name: words(namePart), size: size ? Number(size[1]) : null, upp: upp ? Number(upp[1]) : null };
}

function nameScore(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  let hits = 0;
  for (const w of a) {
    if (b.includes(w)) hits += 1;
    // "pot" / "potting", "plant" / "planter": the same word cut short
    else if (w.length >= 4 && b.some((x) => x.length >= 4 && (x.startsWith(w) || w.startsWith(x)))) hits += 0.7;
  }
  return (2 * hits) / (a.length + b.length);
}

/** The closest active Sage products, best first. Empty when nothing is near enough to show. */
export function closestSageProducts<S extends MatchStock>(product: MatchProduct, stock: S[], take = 5): SageMatch<S>[] {
  const name = words(product.description ?? "");
  if (name.length === 0) return [];
  const size = product.size && product.size > 0 ? product.size : null;
  const upp = product.upp && product.upp > 0 ? product.upp : null;

  const found: SageMatch<S>[] = [];
  for (const s of stock) {
    const text = s.description ?? "";
    if (s.inactive || !text || /do not use/i.test(text)) continue;
    const sage = readSage(text);
    const byName = nameScore(name, sage.name);
    if (byName < 0.3) continue;
    const sameSize = size != null && sage.size != null && size === sage.size;
    const otherSize = size != null && sage.size != null && size !== sage.size;
    const samePalletQty = upp != null && sage.upp != null && upp === sage.upp;
    const score = Math.max(0, Math.min(1, byName * 0.7 + (sameSize ? 0.2 : otherSize ? -0.2 : 0) + (samePalletQty ? 0.1 : 0)));
    if (score >= 0.3) found.push({ stock: s, score, sameSize, samePalletQty });
  }
  found.sort((x, y) => y.score - x.score || x.stock.stockCode.localeCompare(y.stock.stockCode));
  return found.slice(0, take);
}
