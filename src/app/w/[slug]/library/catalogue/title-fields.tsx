import { TextField, TextareaField } from "@/components/form";
import type { TFn } from "@/lib/i18n";
import type { TitleDetails } from "@/server/services/library";

/** The fields of a title, used to add and to edit. Only the title itself is required. */
export function TitleFields({ v, categories, t }: { v?: TitleDetails; categories: string[]; t: TFn }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField name="title" label={t("library.field.title")} required maxLength={300} defaultValue={v?.title} className="sm:col-span-2" />
      <TextField name="author" label={t("library.field.author")} maxLength={200} defaultValue={v?.author ?? ""} />
      <TextField name="isbn" label={t("library.field.isbn")} maxLength={30} defaultValue={v?.isbn ?? ""} autoComplete="off" />
      <TextField name="category" label={t("library.field.category")} hint={t("library.field.categoryHint")} maxLength={80} defaultValue={v?.category ?? ""} list="library-categories" autoComplete="off" />
      <TextField name="language" label={t("library.field.language")} maxLength={60} defaultValue={v?.language ?? ""} />
      <TextField name="publisher" label={t("library.field.publisher")} maxLength={200} defaultValue={v?.publisher ?? ""} />
      <TextField name="published_year" label={t("library.field.year")} type="number" inputMode="numeric" min={1000} max={2200} defaultValue={v?.published_year ?? ""} />
      <TextareaField name="description" label={t("library.field.description")} maxLength={2000} rows={3} defaultValue={v?.description ?? ""} className="sm:col-span-2" />
      <datalist id="library-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </div>
  );
}
