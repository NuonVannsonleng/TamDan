// Message catalogues, one file per product area so each area has a single owner.
// English is the source; Khmer falls back to English for any missing key.
import enCore from "./en/core.json";
import enPeople from "./en/people.json";
import enAcademics from "./en/academics.json";
import enAttendance from "./en/attendance.json";
import enComms from "./en/comms.json";
import enReports from "./en/reports.json";
import enGradebook from "./en/gradebook.json";
import enAssignments from "./en/assignments.json";
import enProgression from "./en/progression.json";
import enRegistration from "./en/registration.json";
import enAdmissions from "./en/admissions.json";
import enLeave from "./en/leave.json";
import enWorkforce from "./en/workforce.json";
import enFees from "./en/fees.json";
import enPayments from "./en/payments.json";
import kmCore from "./km/core.json";
import kmPeople from "./km/people.json";
import kmAcademics from "./km/academics.json";
import kmAttendance from "./km/attendance.json";
import kmComms from "./km/comms.json";
import kmReports from "./km/reports.json";
import kmGradebook from "./km/gradebook.json";
import kmAssignments from "./km/assignments.json";
import kmProgression from "./km/progression.json";
import kmRegistration from "./km/registration.json";
import kmAdmissions from "./km/admissions.json";
import kmLeave from "./km/leave.json";
import kmWorkforce from "./km/workforce.json";
import kmFees from "./km/fees.json";
import kmPayments from "./km/payments.json";

export const en = [enCore, enPeople, enAcademics, enAttendance, enComms, enReports, enGradebook, enAssignments, enProgression, enRegistration, enAdmissions, enLeave, enWorkforce, enFees, enPayments];
export const km = [kmCore, kmPeople, kmAcademics, kmAttendance, kmComms, kmReports, kmGradebook, kmAssignments, kmProgression, kmRegistration, kmAdmissions, kmLeave, kmWorkforce, kmFees, kmPayments];
