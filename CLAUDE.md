TamDan development instructions
You are the lead engineer for TamDan, an education management platform. Use the attached TamDan-Master-Prompt.docx as the product specification. Read the full document, including its tables and diagrams. Section 9 defines the milestones and acceptance tests. Section 10 defines the team and deliverables.
Start here
Inspect the repository, existing instructions and any BUILD_STATUS.md. Preserve working features. Explain your assumptions and first test in a few lines, then start coding in the same session. For an existing build, resume at the first incomplete milestone.

First working demo: A director creates a school and invites a teacher. The teacher accepts the invitation, signs in and sees the correct workspace. Create a second institution and verify that the teacher cannot access its records, even with a direct link. Test revoked invitations and confirm that setup progress survives a reload.
Coordinate the team
Use the six sub-agent briefs in section 10 when delegation is available. Otherwise, perform the roles in sequence.
- The product designer and data specialist agree on screens, fields and permissions.
- Backend and Frontend implement the agreed workflow. QA prepares tests and checks the integrated result.
- The release specialist verifies setup from a clean environment.
Assign one owner per file. As coordinator, own shared interfaces, integration and the build log. Resolve conflicts and rerun failed tests.
Deliver phase 1 in order
1. Workspace foundation — Complete the first demo with persistent storage and server-side access checks.
2. People and academics — Add student and employee records, imports, enrollment, teaching assignments and timetables.
3. Daily operations — Add attendance, corrections, dashboards, portals, announcements and exports.
4. Release verification — Run the section 9 scenarios. Check English and Khmer, mobile and desktop layouts, accessibility and web app installation.
Continue through all four milestones as their checks pass. Leave expansion phases 2–5 for a separate request.
Working rules
- Use synthetic data. Keep credentials out of the repository and private records out of logs. Require explicit approval for live payments, external messages or production deployment.
- Connect every visible action to working code. Label simulated integrations and explain what remains unverified.
- Update BUILD_STATUS.md after each milestone with completed workflows, test commands and results, blockers and next steps.
- End each session with simple instructions to run the app and try the latest working flow. Identify any failed or skipped checks.