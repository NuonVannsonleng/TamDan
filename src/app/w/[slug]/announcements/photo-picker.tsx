"use client";
// Up to four photos for a post. The browser makes each one smaller and redraws it as a plain JPEG, so
// uploads are quick and the place and time a phone hides in a photo never leave the device. The server
// checks and cleans them again.
import { useId, useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { useT } from "@/components/i18n";
import { inputClass } from "@/components/form";
import { buttonClass } from "@/components/ui";

export interface PickedPhoto {
  id: string;
  blob: Blob;
  url: string;
  alt: string;
}
const MAX = 4;
const LONGEST = 1600; // pixels
const MAX_BYTES = Math.min(1_900_000, (Number(process.env.UPLOAD_LIMIT_MB ?? 16) * 1_000_000 - 100_000) / MAX); // all photos travel in one request

async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, LONGEST / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff"; // see-through pictures would turn black
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  for (const quality of [0.82, 0.65, 0.45, 0.3]) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error("too large");
}

export function PhotoPicker({ photos, onChange, error }: { photos: PickedPhoto[]; onChange: (p: PickedPhoto[]) => void; error?: string }) {
  const t = useT();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const add = async (files: File[]) => {
    setProblem(files.length + photos.length > MAX ? t("feed.error.tooMany") : null);
    setBusy(true);
    const next = [...photos];
    for (const f of files.slice(0, MAX - photos.length)) {
      try {
        const blob = await shrink(f);
        next.push({ id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob), alt: "" });
      } catch {
        setProblem(t("feed.error.cantOpen", { name: f.name }));
      }
    }
    onChange(next);
    setBusy(false);
  };
  const message = problem ?? error;

  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm font-medium text-ink">
        {t("feed.photos")} <span className="text-xs font-normal text-ink-muted">({t("common.optional")})</span>
      </legend>
      {photos.length > 0 && (
        <ul className="mb-3 grid gap-3 sm:grid-cols-2">
          {photos.map((p, i) => (
            <li key={p.id} className="flex animate-reveal gap-3 rounded-2xl border border-line p-2">
              <img src={p.url} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
              <div className="min-w-0 flex-1">
                <label htmlFor={`${id}-${p.id}`} className="mb-1 block text-xs font-medium text-ink-muted">
                  {t("feed.describe", { n: i + 1 })}
                </label>
                <input id={`${id}-${p.id}`} value={p.alt} maxLength={200} onChange={(e) => onChange(photos.map((x) => (x.id === p.id ? { ...x, alt: e.target.value } : x)))} className={inputClass} />
              </div>
              <button
                type="button"
                aria-label={`${t("common.remove")}: ${t("feed.photoN", { n: i + 1 })}`}
                onClick={() => {
                  URL.revokeObjectURL(p.url);
                  onChange(photos.filter((x) => x.id !== p.id));
                }}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-2"
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void add(files);
        }}
      />
      {photos.length < MAX && (
        <button type="button" onClick={() => input.current?.click()} disabled={busy} aria-describedby={`${id}-hint`} className={buttonClass("secondary")}>
          {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <ImagePlus aria-hidden className="h-4 w-4" />}
          {t("feed.addPhotos")}
        </button>
      )}
      {message && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {message}
        </p>
      )}
      <p id={`${id}-hint`} className="mt-2 text-xs text-ink-muted">
        {t("feed.photoHint")}
      </p>
    </fieldset>
  );
}
