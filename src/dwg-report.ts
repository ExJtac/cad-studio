export const drawingFileLimit = 32 * 1024 * 1024;
export const dwgPlanningLimit = 64 * 1024 * 1024;
export const dwgWasmCeilingMiB = 256;

const scopes = ["model", "definition", "paper", "structure", "support", "unknown"] as const;
const outcomes = ["imported", "omitted", "unresolved", "structural"] as const;
export type DwgScope = typeof scopes[number];
export type DwgOutcome = typeof outcomes[number];
export type DwgReportRow = Readonly<{
  index: number; handle?: string; type: string; scope: DwgScope; outcome: DwgOutcome;
  explicitOwner?: string; resolvedOwner?: string; importedId?: string; reasons: readonly string[];
}>;
export type DwgImportReport = Readonly<{
  sourceName: string; sourceBytes: number; sha256: string; dwgVersion: string;
  decoder: string; decoderSha256: string; readStatus: 0 | 4; objectCount: number;
  settings: readonly string[]; rows: readonly DwgReportRow[];
}>;

const trusted = new WeakSet<object>();
const sha = /^[0-9a-f]{64}$/;
const handle = /^[1-9A-F][0-9A-F]*$/;
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error("Invalid DWG import report record.");
  }
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string" || !value.length) throw new Error("Invalid DWG import report text.");
  return value;
}
function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid DWG import report count.");
  return value;
}
function enumeration<T extends string>(choices: readonly T[], value: unknown): T {
  if (!choices.includes(value as T)) throw new Error("Invalid DWG import report classification.");
  return value as T;
}
function matching(value: unknown, format: RegExp): string {
  const text = string(value);
  if (!format.test(text)) throw new Error("Invalid DWG import report source identity.");
  return text;
}
function optional(value: unknown): string | undefined {
  return value === undefined ? undefined : matching(value, handle);
}
function reasons(value: unknown): readonly string[] {
  if (!Array.isArray(value)) throw new Error("Invalid DWG import report reasons.");
  return Object.freeze(value.map(string));
}

export function validateDwgReport(value: unknown): DwgImportReport {
  if (value && typeof value === "object" && trusted.has(value)) return value as DwgImportReport;
  const raw = record(value, ["sourceName", "sourceBytes", "sha256", "dwgVersion", "decoder", "decoderSha256", "readStatus", "objectCount", "settings", "rows"]);
  const sourceBytes = integer(raw.sourceBytes);
  const objectCount = integer(raw.objectCount);
  const readStatus = raw.readStatus;
  if (sourceBytes === 0 || (readStatus !== 0 && readStatus !== 4) ||
      !Array.isArray(raw.rows) || raw.rows.length !== objectCount) throw new Error("Invalid DWG import report coverage.");
  const seenHandles = new Set<string>();
  const seenIds = new Set<string>();
  let previousIndex = -1;
  const rows = raw.rows.map(value => {
    const row = record(value, ["index", "handle", "type", "scope", "outcome", "explicitOwner", "resolvedOwner", "importedId", "reasons"]);
    const index = integer(row.index);
    const handle = optional(row.handle);
    const scope = enumeration(scopes, row.scope);
    const outcome = enumeration(outcomes, row.outcome);
    const importedId = row.importedId === undefined ? undefined : string(row.importedId);
    const notes = reasons(row.reasons);
    if (index >= objectCount || index <= previousIndex || (handle && seenHandles.has(handle)) ||
        (importedId && seenIds.has(importedId)) || (outcome === "imported") !== Boolean(importedId) ||
        ((outcome === "omitted" || outcome === "unresolved") && !notes.length)) {
      throw new Error("Invalid DWG import report row coverage or identity.");
    }
    previousIndex = index;
    if (handle) seenHandles.add(handle);
    if (importedId) seenIds.add(importedId);
    return Object.freeze({ index, handle, type: string(row.type), scope, outcome,
      explicitOwner: optional(row.explicitOwner), resolvedOwner: optional(row.resolvedOwner), importedId, reasons: notes });
  });
  const result = Object.freeze({ sourceName: string(raw.sourceName), sourceBytes, sha256: matching(raw.sha256, sha),
    dwgVersion: string(raw.dwgVersion), decoder: string(raw.decoder), decoderSha256: matching(raw.decoderSha256, sha),
    readStatus, objectCount, settings: reasons(raw.settings), rows: Object.freeze(rows) });
  trusted.add(result);
  return result;
}

export function dwgReportSummary(report: DwgImportReport) {
  let imported = 0, omitted = 0, unresolved = 0, presentation = 0;
  for (const row of report.rows) {
    if (row.outcome === "imported") { imported++; if (row.reasons.length) presentation++; }
    if (row.outcome === "omitted") omitted++;
    if (row.outcome === "unresolved") unresolved++;
  }
  return { imported, omitted, unresolved, presentation };
}
