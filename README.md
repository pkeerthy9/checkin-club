# CheckIn Club

[Open the live site](https://hackathon-check-in-demo.poisedstoat256.chatgpt.site)

Organizers submit an event with its schedule, venue, description, public contact email, and an optional image poster. The browser resizes poster uploads for the event cards and registration page. New listings and edits require site admin approval. Published listings retain their last approved details while changes wait in the admin review queue. Organizers use an event-specific key to see totals, resubmit edits, and close or reopen registration.

Participants choose an approved event and immediately receive a QR pass after registering. They can download it or open My passes in the same browser to recover it. If they lose browser access, the admin can download the original pass and share it privately after verifying their identity. The app does not send email.

Admins approve or hide listings, switch event rosters, and scan passes continuously. An organizer or admin can delete an event from public view, which closes registration and check-in while retaining the roster. Admins can restore a deleted event as hidden before approving it again. The admin can optionally keep the desk unlocked in the current tab through a refresh. The admin can assign an organizer key to a legacy listing or replace a lost key after verifying the organizer and share the new key privately. A pass only works for the event where it was issued.

## Website help

Use **Site help** to ask about registration, QR passes, event listings, or admin check-in. The built-in helper can show details from public listings and link you to the right page. Messages stay in the current page and are not sent to a chat service.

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
