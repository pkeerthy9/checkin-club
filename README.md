# Hackathon Check-in

Participants select an event, register with their name and email, and get a unique QR pass on screen. They can download it immediately. The app does not send email. The organizer sees the private roster and scans passes, uploads QR images, or enters pass codes manually.

## Run locally

Use Node.js 24 or newer.

```sh
npm ci
export ADMIN_KEY="$(openssl rand -hex 32)"
npm start
```

Open http://localhost:3000. Use the generated key from your own terminal environment to unlock **Admin**. Set `EVENT_NAME` to customize the event name. SQLite uses `data/event.db` by default. Set `DATA_DIR` to a persistent directory for deployment. The roster begins empty and grows through registration. Camera scanning requires localhost or HTTPS.

## Hosted app

The Sites deployment uses D1 for registrations and ChatGPT sign-in for admins. Set the private runtime variable `ADMIN_EMAIL` to the email of the event organizer’s ChatGPT account. Participant registration is public. The organizer’s email allowlist is checked server-side before each roster read and check-in. The Node version uses its own `ADMIN_KEY` and never trusts identity headers.

## Duplicate scans

An atomic database update records the arrival only when the pass has no check-in time. Concurrent attempts for the same pass return one success and one duplicate response. Each email address can register once.
