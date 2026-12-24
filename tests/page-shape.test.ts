import { describe, expect, it } from "vitest";
import { shapeOf } from "@/components/page-shape";

const id = "0d8f9a34-1c1e-4c53-9a55-2f1f5d1c7a10";

describe("loading shapes", () => {
  it.each([
    ["/w/sunrise", "home"],
    ["/w/sunrise/feed", "feed"],
    ["/w/sunrise/students", "people"],
    ["/w/sunrise/students/new", "form"],
    ["/w/sunrise/settings", "form"],
    ["/w/sunrise/settings/members", "people"],
    ["/w/sunrise/finance", "figures"],
    ["/w/sunrise/finance/invoices", "list"],
    [`/w/sunrise/finance/invoices/${id}`, "detail"],
    [`/w/sunrise/attendance/${id}`, "register"],
    [`/w/sunrise/learners/${id}/results`, "figures"],
    ["/w/sunrise/fees", "money"],
    ["/w/sunrise/timetable", "week"],
  ])("%s looks like %s", (path, shape) => expect(shapeOf(path)).toBe(shape));
});
