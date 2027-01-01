// formatString's text: "Hi ${/name}, ${formatDate(value:${/day}, format:'d MMM')}" -> [ "Hi ", {"@path"}, ", ", {"@call"} ]
export function parseFormat(src: string): unknown[] {
  let i = 0;
  const space = (): void => { while (/\s/.test(src[i])) i++; };
  const expect = (c: string): void => {
    if (src[i] !== c) throw new Error(`"${c}" is missing in "${src}".`);
    i++;
  };
  const quoted = (q: string): string => {
    let s = "";
    for (i++; src[i] !== q; i++) {
      if (src[i] === "\\") i++;
      if (i >= src.length) throw new Error(`A string is not closed in "${src}".`);
      s += src[i];
    }
    i++;
    return s;
  };
  // one value, up to one of `end`, which is left unread
  const value = (end: string): unknown => {
    space();
    if (src.startsWith("${", i)) {
      i += 2;
      const inner = value("}");
      expect("}");
      space();
      return inner;
    }
    if (src[i] === "'" || src[i] === '"') {
      const s = quoted(src[i]);
      space();
      return s;
    }
    let word = "";
    while (i < src.length && src[i] !== "(" && !end.includes(src[i])) word += src[i++];
    word = word.trim();
    if (src[i] === "(") {
      i++;
      const args: Record<string, unknown> = {};
      for (space(); i < src.length && src[i] !== ")"; space()) {
        let key = "";
        while (i < src.length && src[i] !== ":") key += src[i++];
        expect(":");
        args[key.trim()] = value(",)");
        if (src[i] === ",") i++;
      }
      expect(")");
      space();
      return { "@call": word, args };
    }
    if (/^-?\d+(\.\d+)?$/.test(word)) return Number(word);
    if (word === "true" || word === "false") return word === "true";
    return word === "null" ? null : { "@path": word };
  };
  const out: unknown[] = [];
  let text = "";
  while (i < src.length) {
    if (src.startsWith("\\${", i)) { text += "${"; i += 3; continue; }
    if (!src.startsWith("${", i)) { text += src[i++]; continue; }
    i += 2;
    if (text) out.push(text);
    text = "";
    out.push(value("}"));
    expect("}");
  }
  if (text) out.push(text);
  return out;
}
