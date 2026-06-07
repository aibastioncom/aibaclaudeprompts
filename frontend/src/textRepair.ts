// Undo classic UTF-8-decoded-as-Latin-1 mojibake (e.g. "Â·" -> "·").
//
// The corruption happens upstream of this app (terminal/clipboard emits
// double-encoded bytes — see ~/Desktop/cladue_copy_paste_issue.txt), so this
// is a defensive repair applied to pasted text on the way in.
//
// Safe/idempotent: returns the input unchanged unless it both shows mojibake
// markers AND round-trips cleanly through Latin-1 -> UTF-8.
export function repairMojibake(s: string): string {
  // Markers of the Â/Ã/â lead bytes that begin mis-decoded UTF-8 sequences.
  if (!/[ÂÃâ]/.test(s)) return s;
  try {
    const bytes = Uint8Array.from([...s].map((c) => {
      const code = c.charCodeAt(0);
      if (code > 0xff) throw new Error('real-unicode'); // not pure mojibake
      return code;
    }));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return s; // genuine multibyte text, or not valid UTF-8 -> leave as-is
  }
}
