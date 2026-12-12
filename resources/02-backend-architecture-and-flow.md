# Clinic Management System --- Backend, Architecture and Workflow

**Status:** Backend architecture baseline\
**Stack:** React + Vite + TypeScript, Supabase, PostgreSQL, Supabase
Auth, Edge Functions, Realtime and private Storage.

## 1. System goals

The backend must reliably support:

-   Adaptive patient registration
-   Mobile OTP verification
-   Patient identity matching and duplicate review
-   Permanent patient profiles and separate visit records
-   Daily clinic-wide token allocation
-   Clinic schedules and registration cut-off
-   Live queue management
-   Doctor/receptionist/admin permissions
-   Consultation, prescriptions and recommended tests
-   PDF generation and private document storage
-   WhatsApp delivery and reminders
-   Audit logs and scheduled backups

The backend is the source of truth. The browser must not independently
decide token numbers, queue order, access permissions or document
ownership.

## 2. High-level architecture

``` mermaid
flowchart TB
    P[Patient mobile/browser]
    R[Receptionist dashboard]
    D[Doctor restricted workspace]
    A[Admin dashboard]

    FE[React + Vite + TypeScript]
    AUTH[Supabase Auth / OTP provider]
    API[Supabase Edge Functions]
    DB[(PostgreSQL)]
    RT[Supabase Realtime]
    ST[(Private Supabase Storage)]
    WA[WhatsApp Business API provider]
    PDF[Server-side PDF generation]

    P --> FE
    R --> FE
    D --> FE
    A --> FE

    FE --> AUTH
    FE --> API
    FE --> DB
    DB --> RT
    RT --> FE
    API --> DB
    API --> PDF
    PDF --> ST
    API --> ST
    API --> WA
    WA --> API
```

### Main responsibilities

  -----------------------------------------------------------------------
  Layer                               Responsibility
  ----------------------------------- -----------------------------------
  React frontend                      Screens, input, client-side
                                      validation and realtime display

  Supabase Auth                       Staff authentication and patient
                                      mobile OTP flow, subject to
                                      provider setup

  PostgreSQL                          Permanent source of truth for
                                      patients, visits, tokens, queue and
                                      clinical records

  RLS                                 Enforce row-level access
                                      restrictions

  Edge Functions                      Sensitive workflows and external
                                      API integration

  Realtime                            Notify authorized clients of queue
                                      and relevant record changes

  Private Storage                     Store medical PDFs and other
                                      private documents

  WhatsApp provider                   Send approved messages and document
                                      attachments

  PDF service                         Generate branded documents from
                                      authorized server-side data
  -----------------------------------------------------------------------

## 3. Trust boundaries

### Browser is untrusted

The frontend may:

-   Display forms and data the current user is authorized to see.
-   Perform immediate input validation for usability.
-   Subscribe to authorized realtime events.
-   Request backend actions.

The frontend must not:

-   Generate the authoritative token sequence.
-   Decide whether a user is an admin or doctor.
-   Bypass database permissions.
-   Store Supabase service-role credentials.
-   Generate permanent public medical-document URLs.
-   Directly call WhatsApp using provider secrets.
-   Change queue order without server authorization.

### Server-side responsibilities

Sensitive operations should be implemented in Edge Functions and/or
carefully designed PostgreSQL functions with RLS and transaction
guarantees.

Examples:

-   `register-patient`
-   `verify-or-match-patient`
-   `create-visit-and-token`
-   `update-queue`
-   `complete-consultation`
-   `create-prescription`
-   `create-recommended-test`
-   `generate-medical-record-pdf`
-   `generate-prescription-pdf`
-   `generate-tests-pdf`
-   `send-whatsapp-message`
-   `process-whatsapp-webhook`

## 4. Authentication and authorization

### 4.1 Patient

Patients do not receive an application account or dashboard.

Patient flow:

1.  Enter mobile number.
2.  Request OTP through configured provider.
3.  Verify OTP.
4.  Continue to registration.
5.  Use the verified contact for registration matching and delivery.

OTP verification proves control of a phone number; it does not by itself
prove that the person is entitled to view an existing patient's complete
medical record. Do not expose historical medical records to a public
browser session merely because a phone OTP succeeded.

### 4.2 Staff

Use Supabase Auth for staff accounts.

Roles:

-   `admin`
-   `doctor`
-   `receptionist`

Use a trusted role mapping in the database. Do not rely on a role value
supplied by the browser.

### 4.3 Permission baseline

  --------------------------------------------------------------------------------------
  Action                           Receptionist                Doctor              Admin
  ------------------------ -------------------- --------------------- ------------------
  View today's queue                        Yes   Assigned/authorized                Yes
                                                                queue 

  Skip/reposition/recall                    Yes         No by default                Yes

  Search patient                    Yes, scoped           Yes, scoped                Yes

  View medical history       Permission-limited   Assigned/authorized                Yes
                                                             patients 

  Add consultation notes                     No                   Yes                Yes

  Add prescription                           No                   Yes                Yes

  Add recommended tests            Configurable          Configurable                Yes
                                     permission            permission 

  Manage doctor profiles                     No                    No                Yes

  Manage staff and roles                     No                    No                Yes

  Change clinic schedule                     No         No by default                Yes

  Change clinic-wide                         No         No by default                Yes
  cut-off                                                             

  View audit logs                 No by default         No by default                Yes

  Configure WhatsApp                         No                    No                Yes
  integration                                                         
  --------------------------------------------------------------------------------------

The clinic must approve the final permission matrix. The database must
support finer-grained permissions rather than hardcoding every
permission in the UI.

## 5. Core workflow A --- patient registration

``` mermaid
flowchart TD
    A[Patient opens registration] --> B[Choose doctor and date/slot]
    B --> C[Enter mobile number]
    C --> D[Request and verify OTP]
    D --> E{OTP valid?}
    E -- No --> C
    E -- Yes --> F[Match existing patient]
    F --> G{Existing patient?}
    G -- No --> H[Collect full profile and medical history]
    G -- Yes --> I[Ask follow-up or new problems]
    I --> J[Confirm/update profile]
    H --> K[Collect visit symptoms and details]
    J --> K
    K --> L[Validate consent and schedule]
    L --> M[Create visit and allocate token atomically]
    M --> N[Show token]
    N --> O[Queue registration confirmation for WhatsApp]
```

### Registration rules

-   Doctor selection is required.
-   The patient chooses a registration date/available slot.
-   OTP must be verified before the registration can be finalized.
-   New patients complete the full registration form.
-   Returning patients choose follow-up or new problems.
-   Existing history is not silently overwritten.
-   Current symptoms and symptom duration/severity belong to the visit.
-   Consent is recorded with its version and timestamp.
-   Token allocation occurs only after all required validations pass.
-   A failed WhatsApp message does not roll back a successfully created
    registration.

## 6. Core workflow B --- patient matching

1.  Normalize mobile numbers into a consistent international format.
2.  Match against verified contact records.
3.  If one unambiguous match exists, associate the registration with
    that patient.
4.  If no match exists, create a new patient after required details are
    collected.
5.  If multiple possible matches exist, do not merge automatically; flag
    for authorized staff review.
6.  Record the matching method and review action.

Do not use email alone as proof of identity. Do not merge patient
profiles based only on similar names or dates of birth.

## 7. Core workflow C --- token allocation

Token numbering is:

-   Daily
-   Clinic-wide
-   Shared across all doctors
-   Unique for the clinic date
-   Allocated on the server

Suggested display format: `CLN-YYYYMMDD-001`. Keep prefix, date and
sequence as separate database fields.

### Safe allocation

Use a PostgreSQL transaction and a daily counter row:

1.  Validate clinic date, slot and cut-off.
2.  Lock the relevant daily counter row (`SELECT ... FOR UPDATE`) or use
    an equivalent atomic database operation.
3.  Increment the sequence.
4.  Insert token and visit association.
5.  Commit the transaction.
6.  Return the token display value.

Add a unique database constraint for
`(clinic_id, token_date, sequence_number)`.

If two registrations arrive at the same time, one transaction must wait
for the other or receive the next sequence. Never use a client-side
`MAX(token)+1` calculation.

## 8. Core workflow D --- live queue

Queue status values:

-   `waiting`
-   `skipped`
-   `in_consultation`
-   `completed`

The queue has a mutable position independent of the immutable token
number.

### Skip/reposition/recall

-   Receptionist skips a patient who has not arrived.
-   The visit remains registered and retains its original token.
-   Receptionist manually selects a new queue position when re-adding
    the patient.
-   Recall is logged.
-   Every action records actor, timestamp, previous state and new state.
-   The server validates that the transition is allowed.

### Realtime

Subscribe only to authorized queue data. Realtime events should trigger
a fresh authorized query or update a normalized client cache. Realtime
is a delivery mechanism, not an authorization mechanism.

If the connection drops:

-   Show a disconnected/reconnecting indicator.
-   Re-fetch current queue after reconnect.
-   Do not allow stale browser state to overwrite the server's queue.

## 9. Core workflow E --- consultation

1.  Doctor searches by token, phone or email.
2.  Backend verifies doctor permissions and visit access.
3.  Doctor opens patient profile and relevant history.
4.  Doctor records consultation notes.
5.  Doctor adds prescription items.
6.  Doctor adds recommended tests if permitted.
7.  Doctor saves and finalizes the consultation.
8.  Documents are generated from finalized records.
9.  WhatsApp delivery jobs are queued.
10. Receptionist can mark the visit completed according to the clinic's
    workflow.

Prescription and test entries must be linked to a visit. Historical
records must not be overwritten by later visits.

## 10. Core workflow F --- PDF generation and WhatsApp

``` mermaid
flowchart TD
    A[Clinical record finalized] --> B[Authorize document request]
    B --> C[Load patient and visit data server-side]
    C --> D[Generate branded PDF]
    D --> E[Store in private bucket]
    E --> F[Create document metadata]
    F --> G[Create WhatsApp outbox job]
    G --> H[Send via approved provider]
    H --> I[Receive provider response/webhook]
    I --> J[Update delivery status and logs]
```

### Document types

-   Patient medical record PDF
-   Prescription PDF
-   Recommended tests PDF

### WhatsApp reliability

Use an outbox pattern:

1.  Create the document.
2.  Insert an outbound-message job in the database.
3.  A server-side worker/function attempts delivery.
4.  Store provider message ID and response.
5.  Process delivery webhooks.
6.  Retry temporary failures with bounded backoff.
7.  Do not retry permanent failures indefinitely.
8.  Prevent duplicate sends using an idempotency key.

Message statuses can include `queued`, `sending`, `sent`, `delivered`,
`read`, `failed` and `cancelled`, depending on provider support.

Use approved templates where required by WhatsApp rules. Capture consent
and provide a process for updating communication preferences.

## 11. Scheduling and cut-off rules

Admin configures:

-   Clinic opening/closing times
-   Registration windows
-   Registration slots
-   Holidays
-   Special schedules
-   One clinic-wide registration cut-off

All scheduling decisions must be made server-side using the clinic
timezone (`Asia/Kolkata` unless changed by the clinic).

Define behavior for: - Registration before opening - Registration during
an available slot - Registration after cut-off - Full slots - Clinic
holidays - Special schedules - Daylight/timezone changes if the clinic
timezone is ever changed

After cut-off, show the next eligible date and available timings. Do not
silently issue a token for a closed clinic day.

## 12. Backend API/function contracts

Recommended Edge Function responsibilities:

  --------------------------------------------------------------------------
  Function                   Input                   Result
  -------------------------- ----------------------- -----------------------
  `register-patient`         Verified registration   Patient/visit/token IDs
                             payload                 and display token

  `search-patient`           Token, phone or email   Authorized matching
                                                     patient/visit summary

  `update-queue`             Visit ID, action,       Updated queue state and
                             optional target         event
                             position                

  `save-consultation`        Visit ID, notes and     Saved consultation
                             clinical data           

  `save-prescription`        Visit ID and medicine   Prescription ID
                             items                   

  `save-recommended-tests`   Visit ID and test items Recommendation IDs

  `generate-document`        Document type and       Private document
                             record ID               metadata

  `send-whatsapp`            Document/message job ID Provider message
                                                     ID/status

  `whatsapp-webhook`         Provider callback       Updated delivery status
  --------------------------------------------------------------------------

Every function must: - Validate input with a schema. - Authenticate the
caller where required. - Authorize the requested operation. - Avoid
trusting client-supplied role or patient ownership. - Log sensitive
actions. - Return safe error messages without leaking private data.

## 13. Error handling and idempotency

Implement explicit handling for:

-   OTP provider unavailable
-   OTP invalid/expired/rate-limited
-   Duplicate registration submission
-   Patient match ambiguity
-   Slot no longer available
-   Cut-off passed during submission
-   Token allocation conflict
-   Realtime disconnection
-   PDF generation failure
-   Storage failure
-   WhatsApp timeout/rejection
-   Unauthorized record access

Use idempotency keys for registration submissions, token creation
requests and outbound messaging. A browser retry must not create
duplicate visits or tokens.

## 14. Observability and audit

Maintain structured logs for: - Authentication events - Patient matching
and merges - Patient profile changes - Medical history changes - Visit
creation - Token allocation - Queue transitions - Consultation
finalization - Prescription/test changes - Document generation/access -
WhatsApp send attempts and webhooks - Role and schedule changes

Do not put full medical records, OTPs, access tokens or secrets in
application logs.

## 15. Environment configuration

Use separate development, staging and production environments.

Example `.env.example` (placeholders only):

``` env
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=

# Server-side secrets: configure in Supabase Edge Function secrets,
# never in VITE_* variables or frontend source.
SUPABASE_SERVICE_ROLE_KEY=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_WEBHOOK_VERIFY_TOKEN=
OTP_PROVIDER_SECRET=
```

Only public Supabase project URL and anon/publishable key belong in the
browser environment. Service-role and provider secrets must be
configured server-side.

## 16. Testing requirements

### Unit tests

-   Input validation
-   Schedule/cut-off calculation
-   Token formatting
-   Queue transition rules
-   Permission checks
-   Patient matching normalization

### Integration tests

-   OTP verification integration
-   Patient and visit creation
-   Concurrent token allocation
-   Queue event history
-   Prescription/test persistence
-   Private document authorization
-   WhatsApp outbox and webhook processing

### End-to-end tests

-   New patient registration
-   Returning patient follow-up
-   Returning patient new problem
-   Receptionist skip and recall
-   Doctor consultation
-   Admin schedule changes
-   Patient document generation and delivery

## 17. Deployment sequence

1.  Create separate Supabase projects for development/staging and
    production.
2.  Apply database migrations.
3.  Configure Auth providers and OTP.
4.  Configure RLS and test using each role.
5.  Configure private Storage buckets and policies.
6.  Deploy Edge Functions.
7.  Add server-side secrets.
8.  Configure WhatsApp provider and webhook.
9.  Deploy frontend to Vercel.
10. Configure production domains and redirect URLs.
11. Test token concurrency and queue recovery.
12. Configure and test backups.
13. Perform security review before real patient data is entered.

## 18. Operational caveats

-   Free hosting does not mean free OTP, WhatsApp, domain, storage or
    backup.
-   Confirm Supabase plan limits and backup features before launch.
-   Do not use real patient records in development or demo environments.
-   Production handling of health information requires a clinic-approved
    privacy, consent, retention and security policy.
-   Complete legal and security review for applicable Indian
    data-protection and healthcare requirements before production.
