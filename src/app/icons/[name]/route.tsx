import { ImageResponse } from "next/og";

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
  const pad = spec.maskable ? s * 0.18 : 0;
  const inner = s - pad * 2;
  return new ImageResponse(
    (
      <div style={{ width: s, height: s, display: "flex", alignItems: "center", justifyContent: "center", background: "#0f2740" }}>
        <div style={{ width: inner, height: inner, display: "flex", position: "relative", borderRadius: spec.maskable ? 0 : inner * 0.25, background: "#0f2740" }}>
          <div style={{ position: "absolute", left: inner * 0.28, top: inner * 0.31, width: inner * 0.44, height: inner * 0.1, background: "#ffffff" }} />
          <div style={{ position: "absolute", left: inner * 0.45, top: inner * 0.31, width: inner * 0.1, height: inner * 0.41, background: "#ffffff" }} />
          <div style={{ position: "absolute", left: inner * 0.64, top: inner * 0.6, width: inner * 0.16, height: inner * 0.16, borderRadius: inner, background: "#14b8a6" }} />
        </div>
      </div>
    ),
    { width: s, height: s, headers: { "Cache-Control": "public, max-age=86400, immutable" } },
  );
}
