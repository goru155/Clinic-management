# Clinic patient registration

React and TypeScript public registration flow for a Supabase-backed clinic.

## Run locally

With no Supabase environment configured, `npm run dev` starts a local demo
flow automatically. It uses fictional doctors and appointments, accepts the
displayed demo OTP (`123456`), and keeps submissions in browser memory only.
Use fictional patient details; no registration is saved or sent. Phone numbers
ending in `0000` simulate a returning patient, while `9999` and `8888` simulate
staff-review cases. Demo mode is development-only and turns off as soon as both
Supabase values are configured.

To connect a Supabase project, create `web/.env.local` with:

```text
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
```

Then run:

```powershell
npm install
npm run dev
```

## Verify

```powershell
npm run build
npm run lint
```
