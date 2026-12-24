// Colours that help people recognise a person or a class at a glance. They never carry a meaning of
// their own: green, amber and red stay reserved for statuses. The colours are in src/app/hues.css.
export const HUES = 8;

/** The same text always gets the same colour. Neighbours such as "Grade 7A" and "Grade 7B" get different ones. */
export function hueOf(text: string): number {
  let h = 0x811c9dc5;
  for (const c of text.normalize("NFC").trim().toLowerCase()) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return h % HUES;
}

const letters = (word: string) => [...word].filter((c) => /[\p{L}\p{N}]/u.test(c));

/** "Bopha Keo" gives BK. Khmer names give their first consonant: vowels and subscripts don't fit in a circle. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).map(letters).filter((w) => w.length);
  const first = words[0]?.[0] ?? "?";
  if (/\p{Script=Khmer}/u.test(first)) return first;
  const last = words.length > 1 ? words.at(-1)![0]! : "";
  return (first + (/\p{Script=Khmer}/u.test(last) ? "" : last)).toUpperCase();
}

/** The part of a class name people say: "Grade 7A" gives 7A, "English Evening" gives EE. */
export function classMark(name: string): string {
  const code = name.split(/[\s·,()–-]+/).find((w) => w.length <= 4 && /\p{N}/u.test(w));
  return code ? code.toUpperCase() : initials(name);
}
