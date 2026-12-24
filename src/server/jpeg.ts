// Photos are kept as JPEG with only what is needed to draw them. Phones hide the place, the time and
// the camera in a photo; all of that is cut out here, whatever the browser did before.

export interface CleanJpeg {
  data: Uint8Array;
  width: number;
  height: number;
}

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
// APP0 says how to draw it (JFIF), APP14 which colours were used (Adobe). Every other APPn and comments go.
const keeps = (m: number) => !((m >= 0xe1 && m <= 0xef && m !== 0xee) || m === 0xfe);

/** The picture without hidden data, or null when this isn't a complete JPEG. */
export function cleanJpeg(b: Uint8Array): CleanJpeg | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let size: { width: number; height: number } | null = null;
  let i = 2;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++; // padding
      continue;
    }
    if (marker === 0xd9) {
      if (!size) return null;
      parts.push(b.subarray(i, i + 2)); // the end; anything after it is dropped
      return { data: Buffer.concat(parts), ...size };
    }
    if (i + 3 >= b.length) return null;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    let end = i + 2 + len;
    if (len < 2 || end > b.length) return null;
    if (SOF.has(marker)) {
      if (len < 8) return null;
      size = { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
      if (!size.width || !size.height) return null;
    }
    if (marker === 0xda) {
      // Picture data runs until the next real marker.
      while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1] !== 0x00 && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7))) end++;
      if (end + 1 >= b.length) return null;
    }
    if (keeps(marker)) parts.push(b.subarray(i, end));
    i = end;
  }
  return null;
}
