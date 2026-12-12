import { createHash } from "node:crypto";
import type { HeatmapStructure, QuoteValue } from "./heatmap-model";

type QuoteMap = Record<string, QuoteValue>;
type Version = { scope: string; directoryVersion: string; quotes: QuoteMap; at: number };

// Best effort, process-local and bounded, including for arbitrary watchlists.
// A client can land on any worker. The content hash still detects an exact hit,
// otherwise a missing base triggers a full replacement.
const history = new Map<string, Version>();
const maxVersions = 16;
const maxAgeMs = 120_000;

export function sameQuote(left: QuoteValue | undefined, right: QuoteValue) {
  return left && left.price === right.price && left.value === right.value &&
    left.valueSource === right.valueSource && left.changePct === right.changePct &&
    left.turnoverAmount === right.turnoverAmount;
}

function contentHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("base64url");
}

export function createQuoteView(scope: string, structure: HeatmapStructure, quotes: QuoteMap) {
  // A quote supplies every live field. For suspensions and missing periods
  // the directory itself supplies the values, so include those in its hash.
  const directoryVersion = contentHash([structure.codes, structure.overrides.map((stock) =>
    quotes[stock.code] ? [stock.code, stock.name, stock.exchange, stock.boardName, stock.subBoardName] : stock
  )]);
  // Hash the final quotes in directory order. Feed timestamps can stay fixed
  // through corrections and provisional batches can arrive in any order.
  const version = contentHash([scope, directoryVersion, quotes]);
  return { version, scope, directoryVersion, structure, quotes, loadedCount: Object.keys(quotes).length };
}

export function diffQuoteView(
  { version, scope, directoryVersion, structure, quotes }: ReturnType<typeof createQuoteView>,
  since: string | undefined,
  provisional: ReadonlyMap<string, QuoteValue>
) {
  const now = Date.now();
  for (const [key, entry] of history) {
    if (now - entry.at > maxAgeMs) history.delete(key);
  }
  const cached = since && history.get(since);
  const base = cached && cached.scope === scope ? cached : undefined;
  history.delete(version);
  history.set(version, { scope, directoryVersion, quotes, at: now });
  if (history.size > maxVersions) history.delete(history.keys().next().value!);

  if (since === version) {
    return { view: { version, baseVersion: version }, changes: [] };
  }

  const changes = Object.entries(quotes).filter(([code, quote]) =>
    !sameQuote(base ? base.quotes[code] : provisional.get(code), quote)
  );
  const removed = (base ? Object.keys(base.quotes) : Array.from(provisional.keys())).filter((code) => !quotes[code]);
  return {
    view: {
      version,
      structure: base?.directoryVersion === directoryVersion ? null : structure,
      baseVersion: base ? since : undefined,
      changedCount: base ? changes.length : undefined,
      removed: removed.length ? removed : undefined,
    },
    changes,
  };
}
