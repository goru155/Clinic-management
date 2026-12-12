# Clinic Management System --- UI Configuration (Pending)

**Status:** UI design is intentionally not finalized.\
**Purpose:** This document defines the UI scope, screens, components,
behaviors, and decisions that must be configured before frontend
implementation. It does not prescribe a final visual design.

## 1. Project context

The application is a clinic patient-registration and management system
with two dashboard areas:

1.  **Receptionist dashboard**
2.  **Admin dashboard**, containing restricted doctor access as a
    separate role

Patients do not receive accounts or dashboards. Patients use the public
registration flow and receive their token and documents through the
configured communication channels.

### Confirmed technical baseline

-   Frontend: React + Vite + TypeScript
-   Styling: Tailwind CSS
-   Forms: React Hook Form + Zod
-   Icons: Lucide
-   Charts: Recharts, where needed
-   Backend: Supabase
-   Database: PostgreSQL
-   Realtime: Supabase Realtime
-   Document storage: private Supabase Storage
-   Hosting target: Vercel
-   Design direction: modern clinical
-   Responsive targets: mobile patient registration; desktop/tablet
    staff dashboards

## 2. UI decisions deliberately left open

Do not assume the following are finalized:

-   Exact brand colors and color tokens
-   Typography family and type scale
-   Logo, clinic identity and brand assets
-   Sidebar versus top navigation
-   Dashboard grid and widget arrangement
-   Table density and pagination style
-   Form step layout and progress indicator
-   Modal, drawer or dedicated-page behavior
-   Empty, loading, error and success-state designs
-   Mobile navigation behavior
-   Light/dark mode support
-   Motion and animation intensity
-   Exact chart types and dashboard metrics presentation
-   PDF visual identity and page templates

These should be configured after the clinic provides its logo, brand
details and preferred UI references.

## 3. Design configuration checklist

Complete this checklist before treating the UI as approved.

### 3.1 Brand foundation

-   [ ] Clinic name
-   [ ] Clinic logo (SVG/PNG preferred)
-   [ ] Clinic address and contact details
-   [ ] Primary brand color
-   [ ] Secondary/accent color
-   [ ] Neutral background and surface colors
-   [ ] Success, warning, error and information colors
-   [ ] Typography family
-   [ ] Font weights and type scale
-   [ ] Border radius scale
-   [ ] Shadow/elevation rules
-   [ ] Icon style
-   [ ] Button and input styles

### 3.2 Layout and navigation

-   [ ] Public registration layout
-   [ ] Receptionist dashboard navigation
-   [ ] Admin dashboard navigation
-   [ ] Doctor role navigation and restricted views
-   [ ] Sidebar, top bar or hybrid navigation
-   [ ] Desktop and tablet breakpoints
-   [ ] Mobile navigation
-   [ ] Breadcrumb and page-title conventions
-   [ ] Search placement and global actions

### 3.3 Interaction patterns

-   [ ] Multi-step/adaptive registration behavior
-   [ ] Form validation and error placement
-   [ ] Confirmation dialogs for destructive or consequential actions
-   [ ] Toast/notification behavior
-   [ ] Table filtering, sorting and pagination
-   [ ] Patient profile tabs
-   [ ] Visit history timeline
-   [ ] Queue row actions
-   [ ] Skip/reposition/recall interaction
-   [ ] Prescription editor
-   [ ] Recommended-test editor
-   [ ] Document preview/download behavior
-   [ ] Session timeout and re-authentication behavior

## 4. Required screens and modules

### 4.1 Public patient registration

The registration experience is adaptive and mobile-first.

Required stages:

1.  Select doctor and available registration date/time.
2.  Enter mobile number.
3.  Verify mobile OTP.
4.  Determine whether the patient is new or returning.
5.  For returning patients, choose follow-up or new problems.
6.  Collect or confirm personal information.
7.  Collect medical history and current symptoms.
8.  Review details and patient consent.
9.  Submit registration.
10. Display the generated token and confirmation details.

Required personal fields:

-   Full name
-   Date of birth
-   Gender
-   Mobile number
-   Email address
-   Residential address
-   Emergency contact number
-   Blood group

Required medical-history fields:

-   Height
-   Weight
-   Current medications
-   Known allergies
-   Smoking
-   Alcohol consumption
-   Physical activity
-   Existing medical conditions
-   Previous surgeries

Current symptoms (multi-select):

-   Headache
-   Sore throat
-   Joint pain
-   Nausea
-   Fever
-   Cough
-   Runny nose
-   Chest pain
-   Difficulty breathing
-   Stomach pain
-   Vomiting
-   Fatigue
-   Dizziness
-   Skin irritation/rashes
-   Other, with free-text details

Visit-specific fields:

-   Symptom duration
-   Symptom severity
-   Medication already taken for symptoms
-   First-time/returning-patient indicator
-   Follow-up/new-problems choice for returning patients
-   Reason for visit
-   Selected doctor
-   Patient consent

The form must not silently overwrite historical medical information.
Existing details should be shown for confirmation or update, with
changes stored as history.

### 4.2 Receptionist dashboard

Required sections:

-   Overview
-   Live queue
-   Registrations
-   Patient search
-   Patient details and visit history
-   Doctor availability
-   WhatsApp/document delivery status
-   Clinic schedule and cut-off visibility

Overview information:

-   Registrations today
-   Waiting patients
-   Skipped patients
-   In-consultation patients
-   Completed visits
-   Doctor availability
-   Registration cut-off status
-   Failed/pending message alerts

Queue actions:

-   Call/advance next patient
-   Mark in consultation
-   Skip patient
-   Recall patient
-   Manually reposition a skipped patient
-   Mark visit completed

The original token must remain unchanged when queue position changes.

### 4.3 Admin dashboard

Required sections:

-   Overview and reports
-   Patients
-   Visits
-   Doctors
-   Staff and roles
-   Prescriptions
-   Recommended tests
-   Clinic schedules
-   Registration slots
-   Holidays and special schedules
-   Token cut-off configuration
-   WhatsApp configuration and logs
-   Documents
-   Audit logs
-   Backup status
-   Clinic profile/settings

Admin functions:

-   Create/edit/deactivate doctor profiles
-   Manage receptionist and doctor accounts
-   Configure role permissions
-   Configure clinic hours and registration slots
-   Configure clinic-wide registration cut-off
-   Review audit and delivery logs
-   View backup status

Doctors use the Admin dashboard area but must have a restricted doctor
role. They must not inherit full admin permissions.

### 4.4 Patient record view

The patient profile should show permanent identity and medical history
separately from individual visits.

Required areas:

-   Patient details
-   Medical history
-   Visit timeline
-   Prescriptions
-   Recommended tests
-   Documents

When a visit is opened from token lookup, provide two prominent tabs:

1.  **Recommended Tests**
2.  **Medicine**

Both must show visit-specific data while preserving historical entries.

### 4.5 Doctor profile

Fields:

-   Full name
-   Profile photo
-   Qualification
-   Specialization
-   Consultation hours
-   Availability
-   Active/inactive status

The selected doctor is attached to the visit, not permanently to the
patient.

## 5. UI states that must be designed

Every data-driven screen should include:

-   Initial loading
-   Empty state
-   Successful data state
-   Validation error
-   Network/server error
-   Permission denied
-   Session expired
-   No search results
-   Realtime disconnected/reconnecting
-   Save in progress
-   Save success/failure
-   WhatsApp delivery pending/failed/delivered
-   Document generation pending/failed/ready

Never rely on color alone to communicate queue status or errors. Include
text labels and accessible status indicators.

## 6. Accessibility and responsive behavior

-   Use semantic HTML and accessible labels.
-   Support keyboard navigation.
-   Ensure visible focus states.
-   Provide readable contrast.
-   Associate validation messages with inputs.
-   Do not communicate status by color alone.
-   Ensure touch targets are usable on phones and tablets.
-   Keep patient registration usable on narrow mobile screens.
-   Keep staff queue actions usable on tablet/desktop.
-   Avoid unnecessary animation in time-sensitive reception workflows.

## 7. PDF visual design

PDFs are clinic-branded, but their exact design remains part of UI
configuration.

Required document templates:

1.  Patient medical record PDF
2.  Prescription PDF
3.  Recommended tests PDF

Each template should support clinic logo, clinic contact details,
patient details, visit/token information, doctor information, document
date and appropriate content. Prescription templates should include
medicine name, dosage, frequency, duration and instructions.

## 8. Suggested component inventory

-   App shell and role-aware navigation
-   Page header and breadcrumbs
-   Search input
-   Filter bar
-   Data table
-   Status badge
-   Patient summary card
-   Visit timeline
-   Adaptive registration stepper
-   OTP input
-   Doctor selector/card
-   Symptom multi-select
-   Medical-history form sections
-   Queue row and queue action menu
-   Prescription editor
-   Recommended-test editor
-   Document status panel
-   Confirmation dialog
-   Toast/alert
-   Empty state
-   Loading skeleton
-   Pagination
-   Audit log viewer

## 9. UI approval gate

Frontend implementation can begin with wireframes, but final styling
should not be considered approved until:

-   [ ] Clinic identity and logo are supplied
-   [ ] Design tokens are approved
-   [ ] Registration flow wireframe is approved
-   [ ] Receptionist dashboard wireframe is approved
-   [ ] Admin dashboard wireframe is approved
-   [ ] Patient profile and visit view are approved
-   [ ] Queue interactions are approved
-   [ ] PDF samples are approved
-   [ ] Mobile and desktop layouts are reviewed

## 10. Non-negotiable behavior

Visual design may change, but these behaviors must remain:

-   Two dashboard areas: Receptionist and Admin.
-   Patient has no login/dashboard.
-   Doctors have restricted role permissions inside the Admin dashboard
    area.
-   Patients select a doctor during registration.
-   Patient records persist across visits.
-   Returning patients choose follow-up or new problems.
-   Token numbering is daily and clinic-wide.
-   Queue repositioning never changes the original token.
-   Queue changes are logged.
-   Patient lookup supports token, phone and email.
-   Patient visit view has Recommended Tests and Medicine tabs.
-   Patient documents are private.
-   Patient record and prescription PDFs are delivered to the patient's
    WhatsApp number, subject to consent and successful provider
    delivery.
