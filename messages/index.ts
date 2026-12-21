// Message catalogues, one file per product area so each area has a single owner.
// English is the source; Khmer falls back to English for any missing key.
import enCore from "./en/core.json";
import enPeople from "./en/people.json";
import enAcademics from "./en/academics.json";
import enAttendance from "./en/attendance.json";
import enComms from "./en/comms.json";
import enReports from "./en/reports.json";
import kmCore from "./km/core.json";
import kmPeople from "./km/people.json";
import kmAcademics from "./km/academics.json";
import kmAttendance from "./km/attendance.json";
import kmComms from "./km/comms.json";
import kmReports from "./km/reports.json";

export const en = [enCore, enPeople, enAcademics, enAttendance, enComms, enReports];
export const km = [kmCore, kmPeople, kmAcademics, kmAttendance, kmComms, kmReports];
