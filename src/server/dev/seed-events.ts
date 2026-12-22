// Synthetic events for one demo institution (local development and tests only), made through the
// regular, permission-checked services. The Events module must be on in the given context.
import { randomUUID } from "node:crypto";
import { many } from "../db";
import { ctxTx, type WorkspaceCtx } from "../access/context";
import { addDays } from "@/lib/dates";
import { cancelEvent, createEvent, markEventAttendance, publishEvent, registerPerson } from "../services/events";

export interface SeedEventsIds {
  today: string;
  /** Someone with events.manage at `campusId`: the services officer. */
  manager: WorkspaceCtx;
  campusId: string;
  /** Current learners at that campus, in order; at least 11. Index 0 has an account and a guardian. */
  learnerIds: string[];
}

export interface SeededEvents {
  /** Over, with attendance recorded: use it for certificates. Index 0 to 8 came. */
  pastEventId: string;
  upcomingEventId: string;
}

export async function seedEvents(ids: SeedEventsIds): Promise<SeededEvents> {
  const { today, campusId, learnerIds } = ids;
  const on = (day: string): WorkspaceCtx => ({ ...ids.manager, today: day });
  const now = on(today);
  const everyone = { campusIds: [], sectionIds: [], roles: [] };
  const add = async (ctx: WorkspaceCtx, input: Record<string, unknown>, publish = true) => {
    const { id } = await createEvent(ctx, { requestKey: randomUUID(), campusId, audience: everyone, ...input });
    if (publish) await publishEvent(ctx, { eventId: id, version: 1 });
    return id;
  };
  const register = async (ctx: WorkspaceCtx, eventId: string, people: string[]) => {
    for (const personId of people) await registerPerson(ctx, { eventId, personId });
  };

  // Ten days ago: nine came, one did not, one is not recorded.
  const before = on(addDays(today, -20));
  const pastDay = addDays(today, -10);
  const pastEventId = await add(before, {
    title: "Science fair (demo)",
    description: "Synthetic demo event. Learners showed their projects.",
    location: "Main hall",
    startDate: pastDay,
    startTime: "08:00",
    endTime: "11:00",
    registration: "open",
    capacity: 15,
  });
  await register(before, pastEventId, learnerIds.slice(0, 11));
  const rows = await ctxTx(before, (tx) => many<{ id: string; person_id: string }>(tx, "select id, person_id from event_registrations where event_id=$1", [pastEventId]));
  await markEventAttendance(on(pastDay), {
    eventId: pastEventId,
    marks: rows.flatMap((r) => {
      const i = learnerIds.indexOf(r.person_id);
      return i < 10 ? [{ registrationId: r.id, attended: i < 9 }] : [];
    }),
  });

  // Full, with a waiting list.
  await register(
    now,
    await add(now, {
      title: "Reading day (demo)",
      description: "Synthetic demo event. Bring a book you like.",
      location: "Library",
      startDate: addDays(today, 7),
      startTime: "13:30",
      endTime: "15:30",
      registration: "open",
      capacity: 6,
      closesOn: addDays(today, 5),
    }),
    learnerIds.slice(1, 9),
  );
  // With free places, so the demo learner or guardian can register.
  const upcomingEventId = await add(now, {
    title: "Sports afternoon (demo)",
    description: "Synthetic demo event. Wear sports clothes and bring water.",
    location: "Sports field",
    startDate: addDays(today, 14),
    startTime: "14:00",
    endTime: "17:00",
    registration: "open",
    capacity: 30,
  });
  await register(now, upcomingEventId, learnerIds.slice(2, 6));
  await add(now, {
    title: "Meeting for parents and guardians (demo)",
    location: "Room 1",
    startDate: addDays(today, 10),
    startTime: "17:00",
    endTime: "18:00",
    audience: { ...everyone, roles: ["guardian", "teacher"] },
  });
  const rained = await add(now, { title: "Garden clean-up (demo)", location: "School garden", startDate: addDays(today, 3) });
  await cancelEvent(now, { eventId: rained, reason: "Heavy rain is expected (demo reason)." });
  await add(now, { title: "School trip (demo draft)", startDate: addDays(today, 30), endDate: addDays(today, 31), registration: "open", capacity: 20 }, false);
  return { pastEventId, upcomingEventId };
}
