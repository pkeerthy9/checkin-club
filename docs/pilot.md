# Campus pilot

## Software rehearsal

Run `node --test` with Node.js 24 or newer. The HTTP rehearsal starts a local server and a temporary SQLite database. It registers 60 sample attendees, sends two overlapping check-ins for each of 45 passes, and checks that the organizer report shows 45 arrivals and 15 still expected. This checks counting under overlapping requests. Measure door-to-confirmation time separately at the event, where phones, cameras, and venue Wi-Fi affect the result.

## Before the event

- Ask one club to use CheckIn Club for an upcoming event. Agree on who will approve the listing, run the door, and handle any support requests.
- Use the official club page or a known institutional contact to confirm who is authorized to publish. Review the submission and publish the event.
- Rehearse locally with sample registrations. Open the pass on one phone and check in on another. Try the same pass twice, try a pass from another event, deny camera access, then enter a valid pass code manually.
- Confirm the organizer can open their totals and download the attendance CSV. Compare its counts against the admin desk.

## During and after the event

Record anonymous check-in durations from when a pass is presented to when the desk confirms arrival. Note when volunteers need the manual fallback and why. Export the final totals, ask the organizer what caused friction, and ask whether they would use CheckIn Club for their next event.

| Metric | Pilot result |
| --- | --- |
| Event type and date | |
| Registered | |
| Checked in | |
| Timed check-ins | |
| Median check-in time | |
| Manual check-ins | |
| Biggest issue and planned fix | |
| Would the organizer use CheckIn Club again? | |

Publish only aggregate results and feedback you have permission to share. Use sample names, emails, and passes in any public recording.

## 90-second walkthrough

| Time | Show |
| --- | --- |
| 0–20 seconds | Submit an event as an organizer and show the admin approval queue. |
| 20–40 seconds | Open the public listing and register to receive a QR pass. |
| 40–65 seconds | Scan the pass, try it again, and explain how the database records only the first arrival. |
| 65–80 seconds | Open the organizer dashboard and download the attendance CSV. |
| 80–90 seconds | Share one measured pilot result and one improvement based on volunteer feedback. |
