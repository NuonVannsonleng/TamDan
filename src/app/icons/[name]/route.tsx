import { ImageResponse } from "next/og";
import { iconSvg, LOGO_NAVY } from "@/lib/logo";

// PWA / home-screen icons rendered on demand (public, static content only).
const SIZES: Record<string, { size: number; maskable?: boolean }> = {
  "icon-192.png": { size: 192 },
  "icon-512.png": { size: 512 },
  "maskable-512.png": { size: 512, maskable: true },
  "apple-icon": { size: 180 },
};

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const spec = SIZES[name];
  if (!spec) return new Response("Not found", { status: 404 });
  const s = spec.size;
  // Phones cut a maskable icon to their own shape: navy to the edge, and the mark well inside.
  const svg = spec.maskable ? iconSvg(s, { background: LOGO_NAVY, dark: true, room: 0.56 }) : iconSvg(s, { background: "#ffffff", radius: name === "apple-icon" ? 0 : s * 0.22 });
  return new ImageResponse(<img alt="" width={s} height={s} src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} />, {
    width: s,
    height: s,
    headers: { "Cache-Control": "public, max-age=86400" },
  });
}
