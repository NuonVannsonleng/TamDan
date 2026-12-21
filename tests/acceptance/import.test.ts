// Spec 9 · Import: Khmer names, one duplicate ID and one invalid row → both errors shown; commit only
// the confirmed valid rows; retrying creates no duplicates; re-uploading flags the IDs as existing.
import { describe, it, expect, beforeAll } from "vitest";
import { systemQuery } from "@/server/db";
import { previewImport, commitImport, getImportJob, errorListCsv } from "@/server/services/imports";
import { seeded, demoCtx, codeOf } from "./helpers";

const CSV = [
  "Student ID,Name,Khmer name,Class,Date of birth",
  "S-101,Sreypov Demo,ស្រីពៅ ដេម៉ូ,Grade 7B,2013-04-05",
  "S-102,ខេង សុភាព,ខេង សុភាព,Grade 7B,",
  "S-101,Duplicate Demo,,Grade 7B,", // duplicate ID within the file
  "S-103,,,Grade 7B,2013-13-40", // invalid: no name, impossible date
  "S-104,Sokha Chan,,Grade 7B,", // similar to an existing learner → review, not merged
].join("\r\n");

async function countPeople() {
  return (await systemQuery<{ n: number }>("select count(*)::int as n from student_profiles sp join institutions i on i.id=sp.institution_id where i.slug='sunrise-demo'"))[0].n;
}

describe("acceptance · import", () => {
  beforeAll(seeded);

  it("previews with row-level errors, commits only confirmed valid rows, and retries safely", async () => {
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    const before = await countPeople();
    const job = await previewImport(reg, "students", CSV);
    expect(await countPeople()).toBe(before); // preview writes nothing
    const status = Object.fromEntries(job.rows.map((r) => [r.row, r.status]));
    expect(status).toEqual({ 1: "valid", 2: "valid", 3: "error", 4: "error", 5: "review" });
    const keys = (row: number) => job.rows.find((r) => r.row === row)!.messages.map((m) => m.key);
    expect(keys(3)).toContain("people.import.duplicateInFile");
    expect(keys(4)).toEqual(expect.arrayContaining(["people.import.missing", "people.import.badDate"]));
    expect(keys(5)).toContain("people.import.similarExisting");
    expect(job.rows[0].values.localName).toBe("ស្រីពៅ ដេម៉ូ".normalize("NFC"));
    // Downloadable error list contains both error rows and the review row.
    const errs = errorListCsv(job, (k) => k);
    expect(errs).toContain("people.import.duplicateInFile");
    expect(errs).toContain("S-103");

    // Selecting an error row is refused; nothing is written.
    expect(await codeOf(commitImport(reg, job.id, [1, 2, 3]))).toBe("validation");
    expect(await countPeople()).toBe(before);

    const res = await commitImport(reg, job.id, [1, 2]);
    expect(res.created).toBe(2);
    expect(await countPeople()).toBe(before + 2);
    // Lost response → retry the same commit: same result, no duplicates.
    const again = await commitImport(reg, job.id, [1, 2]);
    expect(again).toEqual(res);
    expect(await countPeople()).toBe(before + 2);
    expect((await getImportJob(reg, job.id)).status).toBe("committed");
    // Khmer names stored intact and searchable; enrolled into the named class.
    const rows = await systemQuery<{ display_name: string; local_name: string | null; sections: number }>(
      `select p.display_name, p.local_name, (select count(*)::int from enrollments e where e.person_id=p.id) as sections
         from people p join student_profiles sp on sp.person_id=p.id where sp.student_number in ('S-101','S-102') order by sp.student_number`,
    );
    expect(rows).toEqual([
      { display_name: "Sreypov Demo", local_name: "ស្រីពៅ ដេម៉ូ", sections: 1 },
      { display_name: "ខេង សុភាព", local_name: "ខេង សុភាព", sections: 1 },
    ]);
  });

  it("re-uploading the same file flags the imported IDs as existing and creates nothing", async () => {
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    const before = await countPeople();
    const job = await previewImport(reg, "students", CSV);
    for (const r of [1, 2]) {
      const row = job.rows.find((x) => x.row === r)!;
      expect(row.status).toBe("error");
      expect(row.messages.map((m) => m.key)).toContain("people.import.idExists");
    }
    expect(await codeOf(commitImport(reg, job.id, [1, 2]))).toBe("validation");
    expect(await countPeople()).toBe(before);
  });

  it("a teacher cannot import", async () => {
    const dara = await demoCtx("dara", "sunrise-demo");
    expect(await codeOf(previewImport(dara, "students", CSV))).toBe("forbidden");
  });
});
