// A Shift_JIS encoder without dependencies: the reverse of the platform's TextDecoder("shift_jis").
// Built once by decoding every 1- and 2-byte sequence.
let table = null;

function build() {
  const dec = new TextDecoder("shift_jis", { fatal: true });
  table = new Map();
  for (let b = 0x20; b < 0x7f; b++) table.set(String.fromCharCode(b), [b]);
  for (let b = 0xa1; b <= 0xdf; b++) {
    try {
      table.set(dec.decode(Uint8Array.of(b)), [b]);
    } catch {}
  }
  const leads = [];
  for (let b = 0x81; b <= 0x9f; b++) leads.push(b);
  for (let b = 0xe0; b <= 0xfc; b++) leads.push(b);
  for (const lead of leads) {
    for (let trail = 0x40; trail <= 0xfc; trail++) {
      if (trail === 0x7f) continue;
      try {
        const ch = dec.decode(Uint8Array.of(lead, trail));
        if (ch.length === 1 && !table.has(ch)) table.set(ch, [lead, trail]);
      } catch {}
    }
  }
}

/** @param {string} text @returns {Buffer} */
export function encodeSjis(text) {
  if (!table) build();
  const out = [];
  for (const ch of text) {
    if (ch === "\r") out.push(0x0d);
    else if (ch === "\n") out.push(0x0a);
    else {
      const bytes = table.get(ch);
      if (!bytes) throw new Error(`not encodable in Shift_JIS: ${JSON.stringify(ch)} U+${ch.codePointAt(0).toString(16)}`);
      out.push(...bytes);
    }
  }
  return Buffer.from(out);
}
