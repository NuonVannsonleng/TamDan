# Integrations: API, calendar addresses and webhooks

For people who connect another program to TamDan. The owner switches the module on under Settings and
manages keys and webhooks under **Integrations**. The TamDan plan must include the module. Reading goes
on when the plan has ended and the workspace is read-only.

Other programs can only read. Nothing here changes a record.

## Read-only API

```
curl "https://<your TamDan address>/api/v1/students?limit=100" \
  -H "Authorization: Bearer tdk_EXAMPLE-NOT-A-REAL-KEY"
```

- A key works for the whole institution and reads only the kinds of records chosen for it (its scopes).
- It is shown once, expires after at most one year and can be revoked at any time. TamDan stores a hash.
- Send it only in the `Authorization` header. A key in the address is never accepted, because addresses
  end up in logs. If a key was exposed, revoke it.
- Call the API from a server, not from a web page: a key inside a page is public.

### Resources

| Request | Fields of each record |
|---|---|
| `GET /api/v1/students` | `id`, `name`, `local_name`, `number`, `status`, `campus {id, name}`, `classes [{id, name}]` (today's) |
| `GET /api/v1/employees` | `id`, `name`, `local_name`, `number`, `status`, `campuses [{id, name}]` |
| `GET /api/v1/classes` | `id`, `name`, `kind`, `status`, `course {id, code, name}` or `null`, `campus {id, name}` |
| `GET /api/v1/enrollments` | `id`, `student_id`, `class {id, name}`, `status` |
| `GET /api/v1/attendance` | `id`, `date`, `status`, `student_id`, `class {id, name}`, `session_id` |

Values of `status`: students `active`, `withdrawn`, `graduated`, `archived`; employees `active`,
`offboarded`; classes `active`, `archived`; enrollments `active`, `transferred`, `withdrawn`,
`completed`, `graduated`; attendance `present`, `late`, `absent`, `excused`.

Attendance comes from submitted registers only, with the corrected mark if there was a correction. The
API never gives birth dates, phone numbers, email or postal addresses, emergency contacts, guardians, HR
records, notes or reasons for a correction.

New fields may be added. Existing fields keep their name and meaning within `/api/v1/`.

### Pages and filters

```json
{ "data": [ { "id": "…" } ], "next_cursor": "WyJzdHVk…" }
```

| Parameter | Meaning |
|---|---|
| `limit` | Records per page, 1 to 200. Default 50 |
| `cursor` | The `next_cursor` of the page before. Treat it as opaque. `null` means there is no next page |
| `from`, `to` | Attendance only. First and last date, `YYYY-MM-DD`, both included |

Attendance is ordered by date, everything else by `id`. Going through the pages gives every record that
existed when you started exactly once. A record added meanwhile may appear only in your next full read.
Keep the same filters while you follow a cursor. An unknown parameter is refused instead of ignored.

### Errors

Every error has the same shape: `{ "error": { "code": "…", "message": "…" } }`

| Status | Code | Meaning |
|---|---|---|
| 400 | `invalid_parameter`, `invalid_cursor` | Correct the request |
| 401 | `unauthorized` | The key is missing, wrong, expired or revoked. The answer doesn't say which |
| 403 | `missing_scope` | The key may not read this kind of record |
| 403 | `module_off`, `module_not_in_plan`, `institution_suspended` | The institution has to change something |
| 404 | `unknown_resource` | There is no such resource |
| 429 | `rate_limited` | More than 120 requests in a minute with one key, or too many refused requests from one IP address. Wait as long as `Retry-After` says (seconds) |
| 500 | `internal` | Try again later |

## Private calendar address

Any teacher or student can create an address for their own timetable (Timetable → Add to my calendar) and
subscribe to it in a calendar app: `https://<your TamDan address>/api/calendar/<token>.ics`.

- It covers the last 30 days and the next 120 days: class and course, room, start and end in UTC.
  Cancelled meetings have `STATUS:CANCELLED` and say so in the title. No names of people appear.
- The address is the key. It is shown once; replacing it or turning it off ends the old one at once.
- Access is checked at every fetch. Without an active membership, a class that is current or still to
  come, or the module, the answer is `404`, the same as for an address that never existed.

## Webhooks

> **Webhooks are simulated for now.** Events are recorded and shown as delivered, but nothing is sent.
> Real sending needs the product owner's authorization and `TAMDAN_WEBHOOKS_LIVE=1` on the server. It has
> been tested against stand-ins only, never against a real receiver.

TamDan sends a `POST` with a JSON body for each event an endpoint has chosen:

```json
{
  "id": "0d3f3c0e-6b0e-4d3e-8f55-6f1b1f5f0a77",
  "type": "attendance.submitted",
  "created_at": "2026-09-01T01:12:45.120Z",
  "institution_id": "5b0f9c1e-5a37-4a55-b0f5-0f4b7c0f8f10",
  "data": { "session_id": "91be5d0c-0a3e-4e0b-9d0c-2f1f7a5f3c21", "records": 28 }
}
```

`data` holds ids and counts only, never names, marks or amounts. Ask the API for details. A field is left
out when TamDan doesn't know it at that point.

| Event | Fields in `data` |
|---|---|
| `student.created`, `student.updated`, `student.status_changed` | `student_id` |
| `employee.created`, `employee.updated`, `employee.offboarded` | `employee_id` |
| `class.created`, `class.updated`, `class.archived` | `class_id` |
| `enrollment.created` | `student_id`, `class_id`, `enrollment_id` |
| `enrollment.transferred` | `student_id`, `from_class_id`, `class_id` |
| `enrollment.ended` | `student_id`, `class_id`, `enrollment_id` |
| `promotion.applied` | `promotion_id`, `class_id`, `students` (count) |
| `attendance.submitted` | `session_id`, `records` (count) |
| `attendance.corrected` | `session_id`, `attendance_id` |
| `results.published` | `assessment_id` |
| `report_card.published` | `report_card_id`, `student_id` |
| `application.submitted`, `application.status_changed` | `application_id`, `cycle_id`, `student_id` |
| `invoice.issued` | `invoice_id`, `student_id` |
| `invoice.batch_issued` | `fee_plan_id`, `invoices` (count) |
| `invoice.adjusted`, `invoice.voided` | `invoice_id` |
| `payment.recorded` | `payment_id`, `invoice_ids` |
| `payment.reversed` | `payment_id` |
| `test.ping` | none. Sent when the owner presses "Send a test event" |

A promotion moves many learners at once and is reported as one `promotion.applied`, not as one enrollment
event per learner.

### Delivery

- Answer with any `2xx` status within 10 seconds, and do the work afterwards. Redirects are not followed.
- Anything else is tried again after 1, 5, 30 and 120 minutes. After five attempts the delivery is shown
  as failed with its reason, and the owner can send it again.
- The same delivery can arrive twice, for example when your answer was lost. `TamDan-Delivery` stays the
  same for every attempt: remember the ids you have handled and skip repeats. Deliveries can arrive out
  of order.
- When five deliveries in a row have failed for good, the endpoint is paused until the owner resumes it.
  Waiting deliveries are kept; events that happen while it is paused are not recorded for it.
- The address must be `https` on the standard port, with a public host name.

### Check the signature

| Header | Value |
|---|---|
| `TamDan-Signature` | `t=<seconds since 1970>,v1=<HMAC-SHA256 in hex>` |
| `TamDan-Delivery` | The delivery id |
| `TamDan-Event` | The event type |

The signed text is the value of `t`, a dot and the raw body, exactly as received. The key is the whole
signing secret, including `whsec_`. It is shown once, when the endpoint is created; for a new secret,
create a new endpoint and remove the old one.

```js
const { createHmac, timingSafeEqual } = require("node:crypto");

function isFromTamDan(header, rawBody, secret) {
  const { t, v1 } = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false; // older than five minutes
  const expected = createHmac("sha256", secret).update(t + "." + rawBody).digest();
  const given = Buffer.from(v1 ?? "", "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```
