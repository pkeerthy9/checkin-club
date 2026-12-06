# Hackathon Check-in

A single-event check-in desk for volunteers. Scan a QR pass, upload its image, or search for an attendee and enter their pass code. The attendance totals refresh across desks every three seconds.

## Public demo

[Try Hackathon Check-in](https://hackathon-check-in-demo.poisedstoat256.chatgpt.site). Download and upload the sample QR, try a duplicate, or reset the demo. The hosted sample roster is stored in your browser. Run this repository to try the TypeScript and SQLite backend across devices.

## Run the demo

Install Node.js 24 or newer, then run:

```sh
npm ci
npm start
```

Open http://localhost:3000. Download the sample QR and upload it to check in the demo attendee. Try the same pass again to see the duplicate response. Camera scanning requires localhost or HTTPS and permission to use the camera.

## Set up an event

Create a private JSON file containing an array of attendees. Each attendee needs `code`, `name`, and `team` fields. Use a distinct, randomly generated pass code for each attendee and encode the exact code as the QR text. An empty team is accepted.

Set `STAFF_KEY` to a long random secret, `EVENT_NAME` to the event name, and `DATA_DIR` to a fresh persistent directory. With these environment variables set, run:

```sh
node server.ts --import /path/to/attendees.json
npm start
```

Share the staff key privately with volunteers. Use an HTTPS host that runs a single Node process with a persistent disk. Set `PORT` if your host assigns one. Store the roster and database outside the GitHub repository. The demo omits the staff key and seeds fictitious attendees.

## How duplicate scans work

The TypeScript server uses SQLite. The check-in operation changes the row only if its check-in time is still empty. A concurrent request for the same pass returns HTTP 409 after the first one succeeds. The data survives a server restart when the same database directory is retained.
