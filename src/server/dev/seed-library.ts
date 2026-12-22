// SYNTHETIC DEMO DATA (local development and tests only): the library of Sunrise Demo School.
//
// Ten invented titles with copies, a current loan and an overdue one for Chanthy Demo, an overdue
// loan for a learner without an account, a loan for the driver, a returned loan, one title that
// everybody wants (somebody is waiting) and one copy set aside for Chanthy to collect. Lending rules
// are left unsaved, so the settings page shows them as "suggested". Running it again changes nothing.
import { randomUUID } from "node:crypto";
import { addDays } from "@/lib/dates";
import type { WorkspaceCtx } from "../access/context";
import { addCopies, createTitle, findReturn, lendCopy, listTitles, placeHold, returnLoan } from "../services/library";

export interface SeedLibraryIds {
  today: string;
  campusId: string;
  /** Context of the librarian (whole institution). The library module is on. */
  librarian: WorkspaceCtx;
  /** Grade 7A in order; index 0 is Chanthy Demo, who has an account. At least 5. */
  learnerPersonIds: string[];
  /** Bunthoeun Demo, the driver. */
  driverPersonId: string;
}

const TITLES: { title: string; author: string; category: string; language: string; year: number; codes: string[]; shelf: string }[] = [
  { title: "Rivers of the Demo Delta", author: "S. Example", category: "Science", language: "English", year: 2018, codes: ["LIB-0001", "LIB-0002"], shelf: "A1" },
  { title: "ទន្សាយ និងខ្យង (គំរូ)", author: "អ្នកនិពន្ធគំរូ", category: "Stories", language: "Khmer", year: 2015, codes: ["LIB-0003", "LIB-0004", "LIB-0005"], shelf: "B2" },
  { title: "First Steps in Fractions", author: "M. Sample", category: "Mathematics", language: "English", year: 2020, codes: ["LIB-0006", "LIB-0007"], shelf: "A3" },
  { title: "The Lantern Maker", author: "R. Placeholder", category: "Stories", language: "English", year: 2011, codes: ["LIB-0008"], shelf: "B1" },
  { title: "Plants Around Our School", author: "S. Example", category: "Science", language: "English", year: 2019, codes: ["LIB-0009", "LIB-0010"], shelf: "A1" },
  { title: "វចនានុក្រមរូបភាព (គំរូ)", author: "អ្នកនិពន្ធគំរូ", category: "Reference", language: "Khmer", year: 2016, codes: ["LIB-0011"], shelf: "R1" },
  { title: "Example Atlas for Young Readers", author: "Demo Press", category: "Reference", language: "English", year: 2021, codes: ["LIB-0012"], shelf: "R1" },
  { title: "Short Plays for the Classroom", author: "T. Sample", category: "Arts", language: "English", year: 2009, codes: ["LIB-0013", "LIB-0014"], shelf: "C1" },
  { title: "Healthy Food, Healthy Day", author: "N. Placeholder", category: "Health", language: "English", year: 2022, codes: ["LIB-0015"], shelf: "C2" },
  { title: "Bicycle Repair, Step by Step", author: "K. Sample", category: "Skills", language: "English", year: 2014, codes: ["LIB-0016"], shelf: "C3" },
];

export async function seedLibrary(ids: SeedLibraryIds): Promise<void> {
  const { today, campusId, librarian, learnerPersonIds: learners, driverPersonId } = ids;
  if ((await listTitles(librarian)).total > 0) return;
  // The services date everything by the context, so earlier days are the same calls with that date.
  const on = (daysAgo: number): WorkspaceCtx => ({ ...librarian, today: addDays(today, -daysAgo) });
  const lend = (daysAgo: number, personId: string, code: string) => lendCopy(on(daysAgo), { personId, code, requestKey: randomUUID() });
  const giveBack = async (daysAgo: number, code: string) => returnLoan(on(daysAgo), (await findReturn(on(daysAgo), code)).loanId);
  // A learner asks for a title from their own page.
  const ask = (daysAgo: number, personId: string, titleId: string) => placeHold({ ...on(daysAgo), personId, isStudent: true }, titleId);

  const id: Record<string, string> = {};
  for (const { codes, shelf, year, ...t } of TITLES) {
    const r = await createTitle(librarian, { ...t, published_year: year, requestKey: randomUUID() });
    await addCopies(librarian, r.id, { campusId, codes: codes.join("\n"), shelf });
    id[codes[0]] = r.id;
  }

  await lend(40, learners[0], "LIB-0013");
  await giveBack(30, "LIB-0013");
  await lend(20, learners[0], "LIB-0001"); // overdue
  await lend(3, learners[0], "LIB-0006");
  await lend(24, learners[3], "LIB-0009"); // overdue, no account to remind
  await lend(5, driverPersonId, "LIB-0016");
  // Everybody wants "The Lantern Maker": one copy, on loan, one learner waiting.
  await lend(6, learners[2], "LIB-0008");
  await ask(4, learners[4], id["LIB-0008"]);
  // The atlas came back today and is set aside for Chanthy.
  await lend(8, learners[1], "LIB-0012");
  await ask(2, learners[0], id["LIB-0012"]);
  await giveBack(0, "LIB-0012");
}
