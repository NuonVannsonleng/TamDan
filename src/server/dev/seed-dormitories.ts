// Synthetic dormitory data for one demo institution (local development and tests only).
// The rules are an example text: TamDan suggests no dormitory rules.
import { addDays } from "@/lib/dates";
import type { WorkspaceCtx } from "../access/context";
import { moveStay, reserveBed, saveDormitory, saveRoom } from "../services/dormitories";

export interface SeedDormitoryIds {
  /** Someone with dormitory.manage on this campus, e.g. the services officer. */
  services: WorkspaceCtx;
  campusId: string;
  /** At least 16 active learners; index 0 has an account and sees "My room". */
  learnerPersonIds: string[];
}

/**
 * One dormitory with four rooms: five residents (one moved rooms, one is past the last day) and two
 * reservations for next week.
 */
export async function seedDormitories(ids: SeedDormitoryIds): Promise<void> {
  const { services, campusId, learnerPersonIds: L } = ids;
  const day = (n: number) => addDays(services.today, n);
  const dormitory = await saveDormitory(services, {
    name: "Lotus House (demo)",
    campusId,
    rules: "Example rules, replace them with your own:\n1. Quiet hours from 21:00 to 05:30.\n2. Tell the dormitory office before a night away.\n3. Visitors stay in the common room.",
  });
  const room = async (name: string, floor: string, beds: number) => (await saveRoom(services, { dormitoryId: dormitory.id, name, floor, beds })).id;
  const r101 = await room("101", "Ground floor", 4);
  const r102 = await room("102", "Ground floor", 2);
  const r201 = await room("201", "First floor", 2);
  await room("202", "First floor", 4);

  const stay = async (i: number, roomId: string, from: number, to: number | null, checkedIn: boolean, as = services) =>
    (await reserveBed(as, { requestKey: `seed-dormitory-${i}`, personId: L[i], roomId, startDate: day(from), endDate: to === null ? "" : day(to), checkIn: checkedIn })).id;
  await stay(0, r101, -30, null, true);
  await stay(11, r101, -30, 90, true);
  await stay(12, r201, -14, null, true);
  // Entered last month with a last day of yesterday: still checked in, so the bed stays taken.
  await stay(13, r201, -30, -1, true, { ...services, today: day(-30) });
  const moved = await stay(14, r102, -20, null, true);
  await moveStay(services, { stayId: moved, version: 1, requestKey: "seed-dormitory-move", roomId: r101, date: day(-5), endDate: "", reason: "Repairs in room 102" });
  await stay(15, r102, 7, 120, false);
  await stay(10, r102, 7, null, false);
}
