type InputSource = "image" | "document" | "text";
interface ProvenanceRow {
  role: string;
  sources?: {
    input_source_type?: InputSource;
    attachments?: { mimeType: string }[];
    proposals?: unknown[];
  } | null;
}

/** Carry image/document provenance forward even after the original file leaves history. */
export function hankTurnSourceType(
  attachments: { mimeType: string }[],
  rows: ProvenanceRow[],
): InputSource {
  let source: InputSource = attachments.some((file) => file.mimeType !== "application/pdf")
    ? "image"
    : attachments.length
      ? "document"
      : "text";
  for (const row of rows) {
    if (row.sources?.input_source_type === "image") return "image";
    if (row.sources?.input_source_type === "document")
      source = source === "image" ? source : "document";
    for (const file of row.role === "user" ? (row.sources?.attachments ?? []) : []) {
      if (file.mimeType !== "application/pdf") return "image";
      if (source !== "image") source = "document";
    }
    for (const proposal of row.sources?.proposals ?? []) {
      if (!proposal || typeof proposal !== "object") continue;
      const origin = (proposal as { source?: unknown }).source;
      if (origin === "image") return "image";
      if (origin === "document" && source !== "image") source = "document";
    }
  }
  return source;
}
