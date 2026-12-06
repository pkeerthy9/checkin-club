# Hackathon Check-in

Organizers publish an event with a name and date. Each organizer receives a private key that opens registration and check-in totals for that event. The organizer key grants access to totals only.

Participants pick an event, register with their name and email, and get a unique QR pass on screen. They can download it immediately. The app does not send email.

The site admin can switch events, see the participant roster, and scan, upload, or manually enter a pass. A pass only works for the event where it was issued.

## Run locally

Use Node.js 24 or newer.

```sh
npm ci
export ADMIN_KEY="$(openssl rand -hex 32)"
npm start
```

Open http://localhost:3000. Use the generated key from your own terminal environment to unlock **Admin**. Set `EVENT_NAME` to customize the event name. SQLite uses `data/event.db` by default. Set `DATA_DIR` to a persistent directory for deployment. New events start with an empty roster. Upgrading the original single-event version preserves existing registrations under Campus Hackathon. Camera scanning requires localhost or HTTPS.

## Hosted app

The Sites deployment uses D1 and a private admin key. Generate a random 64-character hexadecimal key and store its SHA-256 digest as the secret runtime variable `ADMIN_KEY_SHA256`. Hash the key text without a trailing newline. Keep the original key private and use it on the Admin page. Only requests with the correct key can access the roster or record check-ins. Local startup uses `ADMIN_KEY` directly.

## Duplicate scans

An atomic database update records the arrival only when the pass has no check-in time. Concurrent attempts for the same pass return one success and one duplicate response. Each email address can register once per event.
