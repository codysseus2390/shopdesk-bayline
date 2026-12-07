/** Blank inputs preserve stored values; clearing is a separate, explicit action. */
export function numericDraftPatch(
  draft: Readonly<Record<string, string>>,
  clearFields: ReadonlySet<string>,
): Record<string, number | null> {
  const patch: Record<string, number | null> = {};
  for (const [key, raw] of Object.entries(draft)) {
    if (clearFields.has(key)) {
      patch[key] = null;
      continue;
    }
    if (!raw.trim()) continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error("Enter a valid number before reviewing.");
    patch[key] = value;
  }
  return patch;
}

export function noteDraftPatch(note: string, clear: boolean): { note?: string | null } {
  if (clear) return { note: null };
  return note.trim() ? { note: note.trim() } : {};
}

export function hasDraftChanges(
  draft: Readonly<Record<string, string>>,
  clearFields: ReadonlySet<string>,
): boolean {
  return clearFields.size > 0 || Object.values(draft).some((value) => value.trim() !== "");
}

export function toggleClearField(
  previous: ReadonlySet<string>,
  field: string,
  clear: boolean,
): Set<string> {
  const next = new Set(previous);
  if (clear) next.add(field);
  else next.delete(field);
  return next;
}
