# CheckIn Club
[Open CheckIn Club](https://checkin-club.checkinclub-apps.workers.dev)

Organizers can list events for free. They submit an event with its schedule, venue, description, public contact email, and an optional image poster. The browser resizes poster uploads for the event cards and registration page. New listings and edits require site admin approval. Published listings retain their last approved details while changes wait in the admin review queue. Organizers use an event-specific key to share the registration link, see totals, resubmit edits, and close or reopen registration.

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

## Deploy to Cloudflare Workers

The repository includes a Wrangler configuration for the `checkin-club` Worker and a D1 binding named `DB`. For your own deployment, update the database name and ID in [wrangler.jsonc](wrangler.jsonc).

Connect this repository to the Worker with Cloudflare's [GitHub integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/) and set its production branch to `main`. Use `npm run deploy:worker` as the deploy command. It applies pending D1 migrations before deploying. The build credential needs Workers deployment and D1 write access. The Wrangler configuration builds the Worker during deployment.

For deployment from an authenticated local terminal, use:

```sh
npm ci
npx wrangler login
npm run deploy:worker
```

For hosted admin sign-in, add a Production runtime secret named `ADMIN_PASSWORD` in Cloudflare and deploy. Use a unique password of 16–128 characters, then sign in with username `admin`. Local Node.js development continues to use `ADMIN_KEY`.

## Duplicate scans

An atomic database update records the arrival only when the pass has no check-in time. Concurrent attempts for the same pass return one success and one duplicate response. Each email address can register once per event.

## Campus pilot and portfolio demo

[Try the sample check-in](https://checkin-club.checkinclub-apps.workers.dev/demo) to walk through event approval, registration, duplicate-pass handling, and the attendance report in your browser.

Use the [pilot guide](docs/pilot.md) to rehearse check-in, collect anonymous results, and record a 90-second walkthrough with sample data. Run `node --test` to check event isolation, duplicate scans, and attendance totals locally.
