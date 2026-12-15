# UI Configuration: How the Website Screens Use the Backend

This guide explains [01-ui-configuration-pending.md](./01-ui-configuration-pending.md). That source file defines required screens and interactions, but deliberately does not choose final branding or layout.

## 1. Roles and website areas

The website has a public patient-registration flow and two staff dashboard areas:

- **Receptionist dashboard:** registration assistance, search and live queue management.
- **Admin dashboard:** configuration, reporting and management of clinic data.
- **Doctor role:** restricted access inside the staff application; it is not full admin access.

Patients do not create an app account or receive a dashboard. They complete registration and receive their token and, where configured and consented to, documents through the clinic's communication channel.

The frontend should use role-aware navigation to show relevant controls, but hiding a button is only a usability measure. The backend and RLS still have to reject unauthorized operations.

## 2. Patient registration screens

The registration experience is mobile-first and adaptive. Its stages are:

1. Select an active doctor and available date/slot.
2. Enter mobile number and verify OTP.
3. Determine whether the patient is new or returning.
4. Collect new profile details or confirm existing details.
5. Collect medical history and current visit symptoms.
6. Ask returning patients whether this is follow-up or a new problem.
7. Review details and consent.
8. Submit to the backend and display the server-generated token.

Profile fields such as name, date of birth and address describe the patient. Symptoms, duration, severity, medication already taken, reason for visit and selected doctor describe this visit. The UI should not overwrite historical medical information without making the change explicit.

## 3. Receptionist dashboard

The dashboard combines an overview with a live queue and patient lookup. It can show registrations, waiting/skipped/in-consultation/completed counts, doctor availability, cut-off status and message-delivery alerts.

Queue actions include calling the next patient, starting consultation, skipping, recalling, repositioning and completing a visit. The UI must keep the original token visible even when the queue position changes. Each action requests a backend update and then reflects the authorized server state.

The dashboard also needs registration, patient details/history, doctor availability, delivery status and schedule/cut-off visibility.

## 4. Admin and doctor screens

Admin sections include staff/roles, doctors, schedules, registration slots, holidays, permissions, WhatsApp configuration, documents, audit logs, reports and clinic settings.

Doctor users work in a restricted view. They can open authorized visits, enter consultation notes, prescriptions and permitted recommended tests. A doctor UI must not expose admin-only settings simply because both roles use the same dashboard shell.

## 5. Patient and visit views

The patient profile shows durable patient information and medical history separately from a timeline of individual visits. Each visit can show its own prescriptions, recommended tests and documents.

The visit view requires prominent **Recommended Tests** and **Medicine** tabs. These tabs display records for that visit while preserving earlier visits' information.

## 6. Screen states and interaction requirements

Every data-driven screen should account for loading, empty, success, validation error, network/server error, permission denied, expired session, no search results, saving, realtime reconnecting, and delivery/document generation statuses.

For queue status and errors:

- Include visible text, not color alone.
- Show a disconnected/reconnecting indicator.
- Refresh authorized queue data after reconnecting.
- Do not let stale UI state overwrite server state.

Use confirmation for consequential actions such as repositioning or completing a visit, and show clear success/failure feedback.

## 7. Responsive design and accessibility

The patient registration flow must work on narrow mobile screens. Staff queue actions should be practical on tablet and desktop. Use semantic HTML, labels, keyboard navigation, visible focus, readable contrast and accessible validation messages. Keep touch targets usable and avoid distracting motion in time-sensitive reception tasks.

## 8. Branding decisions intentionally open

The source document leaves colors, typography, clinic logo, navigation layout, dashboard arrangement, table density, form-step presentation, mobile navigation, chart presentation, animation and PDF design for later approval.

Before calling the UI final, obtain clinic identity and assets, approve design tokens and wireframes, review mobile/desktop layouts, approve queue interactions and review sample PDFs.

## 9. Suggested frontend implementation sequence

1. Confirm clinic branding and the UI decisions that are still open.
2. Build the application shell and role-aware navigation.
3. Build the public registration stages and connect them to backend functions.
4. Add receptionist queue/search screens and server-backed actions.
5. Add patient profile and visit-specific clinical views.
6. Add doctor consultation, prescription and test editors.
7. Add admin settings and audit/delivery views.
8. Implement loading, empty, error, permission and reconnect states.
9. Review accessibility and responsive behavior.
10. Test each user journey against backend permissions and real API responses.

This is the UI layer of the full implementation plan; the backend and database behavior is detailed in [01-backend-flow-guide.md](./01-backend-flow-guide.md) and [02-database-schema-guide.md](./02-database-schema-guide.md).
