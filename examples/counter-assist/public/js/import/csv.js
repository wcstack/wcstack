// A streaming CSV parser (RFC 4180): quoted fields may hold commas, doubled quotes and newlines.
// Text arrives in chunks of any size; a record is handed over as soon as it is complete.

export class CsvParser {
  /** @param {(fields: string[], recordNo: number) => void} onRecord  recordNo 1 is the header */
  constructor(onRecord) {
    this.onRecord = onRecord;
    this.fields = [];
    this.field = "";
    this.inQuotes = false;
    this.quoteClosed = false; // just after a closing quote
    this.pendingCR = false;
    this.recordNo = 0;
    this.recordStartLine = 1;
    this.line = 1;
    this.sawAny = false;
  }

  emitRecord() {
    this.fields.push(this.field);
    this.field = "";
    const fields = this.fields;
    this.fields = [];
    this.quoteClosed = false;
    // a blank line is not a record
    if (fields.length === 1 && fields[0] === "") return;
    this.recordNo++;
    this.onRecord(fields, this.recordNo);
  }

  /** @param {string} text */
  push(text) {
    let i = 0;
    const n = text.length;
    if (this.pendingCR) {
      this.pendingCR = false;
      if (text.charCodeAt(0) === 10) i = 1;
    }
    while (i < n) {
      if (this.inQuotes) {
        const q = text.indexOf('"', i);
        if (q < 0) {
          const part = text.slice(i);
          this.field += part;
          this.line += countNewlines(part);
          return;
        }
        const part = text.slice(i, q);
        this.field += part;
        this.line += countNewlines(part);
        // a quote: either the end of the field or the first of a doubled quote
        if (q + 1 >= n) {
          // decide with the next chunk
          this.inQuotes = false;
          this.quoteClosed = true;
          this.maybeDoubled = true;
          return;
        }
        if (text.charCodeAt(q + 1) === 34) {
          this.field += '"';
          i = q + 2;
        } else {
          this.inQuotes = false;
          this.quoteClosed = true;
          i = q + 1;
        }
        continue;
      }
      const c = text.charCodeAt(i);
      if (this.maybeDoubled) {
        this.maybeDoubled = false;
        if (c === 34) {
          // it was a doubled quote that straddled two chunks
          this.field += '"';
          this.inQuotes = true;
          this.quoteClosed = false;
          i++;
          continue;
        }
      }
      if (c === 44) {
        // ,
        this.fields.push(this.field);
        this.field = "";
        this.quoteClosed = false;
        i++;
      } else if (c === 10 || c === 13) {
        this.emitRecord();
        this.line++;
        this.recordStartLine = this.line;
        if (c === 13) {
          if (i + 1 >= n) {
            this.pendingCR = true;
            return;
          }
          if (text.charCodeAt(i + 1) === 10) i++;
        }
        i++;
      } else if (c === 34 && this.field === "" && !this.quoteClosed) {
        this.inQuotes = true;
        this.quoteStartRecord = this.recordNo + 1;
        i++;
      } else {
        // plain run up to the next special character
        let j = i + 1;
        while (j < n) {
          const d = text.charCodeAt(j);
          if (d === 44 || d === 10 || d === 13) break;
          j++;
        }
        this.field += text.slice(i, j);
        i = j;
      }
    }
  }

  /** @returns {{ unterminatedQuote: number } | null}  the record number whose quote never closed */
  end() {
    this.maybeDoubled = false;
    if (this.inQuotes) {
      const rec = this.recordNo + 1;
      this.inQuotes = false;
      this.fields = [];
      this.field = "";
      return { unterminatedQuote: rec };
    }
    if (this.field !== "" || this.fields.length) this.emitRecord();
    return null;
  }
}

function countNewlines(s) {
  let k = 0;
  let p = -1;
  while ((p = s.indexOf("\n", p + 1)) >= 0) k++;
  return k;
}

/** Parse a whole text (tests and small files). */
export function parseCsv(text) {
  const rows = [];
  const p = new CsvParser((f) => rows.push(f));
  p.push(text);
  const end = p.end();
  return { rows, ...(end ?? {}) };
}

/**
 * Tell the encoding from the first bytes: a UTF-8 BOM, valid UTF-8, or Shift_JIS.
 * @param {Uint8Array} head
 * @returns {"utf-8-bom" | "utf-8" | "shift_jis"}
 */
export function detectEncoding(head) {
  if (head.length >= 3 && head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return "utf-8-bom";
  // cut at the last newline so a multi-byte character split by the chunk does not count as invalid
  let end = head.length;
  const nl = head.lastIndexOf(0x0a);
  if (nl > 0) end = nl;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head.subarray(0, end));
    return "utf-8";
  } catch {
    return "shift_jis";
  }
}

export function decoderFor(encoding) {
  return encoding === "shift_jis" ? new TextDecoder("shift_jis") : new TextDecoder("utf-8", { ignoreBOM: false });
}

export function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
