# Meeting Companion

> **IMPORTANT: after every change to `AGENTS.md`, run `npm run sync:agents` from
> `app/`** and commit both files. It copies this file to
> `.github/copilot-instructions.md` for GitHub Copilot. Never edit that copy;
> `npm test` fails if the two differ. `CLAUDE.md` imports this file by itself.

> **IMPORTANT: when a data shape or rule changes, update `SCHEMA.md` in the same
> commit**, both diagrams and tables. This covers fields, types, limits, access
> and checks in `firestore.rules`, `app/functions/index.js`, the services or votes.

> **IMPORTANT: when you add, move, rename or delete a file, update `MAP.md` in the
> same commit.** `npm test` fails if a file is missing or a link is broken.

> **IMPORTANT: when a screen changes, update `SCREEN.md` in the same commit.** This
> covers its address, access, content, buttons, inputs and what it saves. `npm test`
> fails if a screen address or a fixed button label is missing.

Mobile-first web app that helps a Toastmasters club run its meetings: attendees
vote and send written feedback from their phones, and an admin sets up and
controls the meeting. Doral Toastmasters is the first club.

**Principle:** support the meeting, don't replace it. Scan, give feedback or
vote, put the phone away.

When documents disagree, trust the code, then this file, then `README.md`.
`planning/` describes the intended product, not what is built.

## Status

| Feature | State |
|---|---|
| Admin Google sign-in, member directory | Built, in Firestore |
| Meeting setup and Ready -> Active -> Finished -> Reset | Built, live through Firestore |
| Sending feedback | Built, through the `submitFeedback` function |
| Voting and results | Built, through the `submitVote` function; winners are saved when voting closes |
| Admin view of feedback | Not built; the app can't read saved feedback |
| Feedback emails | Not built; feedback stays `deliveryStatus: "pending"`. **Pending decision:** which email service to use |
| More than one club | Data is separated by club, but `clubId` is fixed to `doral` |
| Full local test mode | Built: `npm run emulators`, with sample data |

## Architecture

Plain HTML, CSS and JavaScript. No framework, bundler or build step. GitHub
Pages serves the site; the browser talks directly to Firebase.

```text
pages/*  <- app.js <- router.js      screens, chosen by URL hash
   |
state.js                             in-memory state
   |
adminAuth / memberService / meetingService -> Firebase Auth, Firestore (firestore.rules)
feedbackService -> submitFeedback function -> Firestore (Admin SDK, bypasses rules)
voteService -> submitVote function -> Firestore; admins read votes directly
```

`MAP.md` lists every file and its purpose.

## Data

Fields, limits and rules for each type are in `SCHEMA.md`. Firestore, all under `clubs/{clubId}/`:

| Path | Browser access |
|---|---|
| `admins/{uid}` | Read own active record only; created by hand in the console |
| `members/{id}` | Club admins read, create, update; no delete |
| `publicMeeting/current` | Public read; club admins write |
| `publicMeeting/current/participants/{id}` | Public read if in the current meeting; club admins write |
| `votes/{id}` | Club admins read; only the function writes |
| `feedback/`, `feedbackRateLimits/` | None; only the functions |

- `revision` goes up by 1 on every meeting change and prevents overwrites.
- `meetingGeneration` goes up on reset and rejects feedback for an old meeting.
- `votingClosed` stops votes while feedback continues; finishing also closes voting.
- `bestSpeaker`, `bestEvaluator` and `bestTableTopics` in the meeting are `null`
  until voting closes, then a list with the winner, empty without votes. With a tie,
  they stay `null` until the admin chooses.
- A participant document ID is person + role; `participantId` is the person.

## Rules for changes

**Privacy and security**
- Never expose member emails in attendee screens, `AppState` or `publicMeeting`.
- Never load the `members` collection on an attendee screen.
- Attendees never sign in. Feedback is anonymous unless they add their name.
- Attendees never see vote totals or anyone's feedback.
- Enforce access in `firestore.rules` or the function, never only in the UI.
- No secrets or real member data in the repo. The Firebase web `apiKey` is public
  by design.
- Reset must never delete undelivered feedback.

**Code**
- Scripts share globals, not imports. Add new files to `index.html` before `app.js`.
- Pages return HTML strings; events are attached after rendering.
- Wrap user-provided text in `escapeHtml()`.
- Pages use the services; they never call Firestore directly.
- A new data field usually changes the service or function, `firestore.rules`,
  the form, the tests and `SCHEMA.md` together.

**Scope:** no attendee accounts, agendas, timers, AI feedback or club sign-up
unless asked. Voting has exactly three awards: Best Speaker, Best Evaluator and
Best Table Topics Speaker. The admin breaks ties; the app never picks for them.

## Commands

```bash
python3 -m http.server 8000        # from the repo root: http://localhost:8000
cd app && npm ci --prefix functions && npm ci   # once after cloning
cd app && npm test                 # unit tests
cd app && npm run test:rules       # rules tests; needs Java
cd app && npm run emulators        # whole app on local emulators: http://localhost:8001
cd app && npm run sync:agents      # after every change to AGENTS.md
```

The local page uses the **shared** cloud project `tm-meeting-companion-dev`:
admin changes, feedback and votes are real. Use `npm run emulators` to test.

## Deployment

- Merging does not deploy `firestore.rules` or the function; someone with
  Firebase access must do it.
- Never deploy or change the Firebase project without explicit approval.
- Work on a branch and merge into `main` through a pull request.

## More detail

- `MAP.md`: where everything is and what each file does
- `SCREEN.md`: every screen, who can open it, what goes in and what comes out
- `SCHEMA.md`: data types, access and rules, with diagrams
- `README.md`: setup, using the app, admin access, tests and deployment
- `planning/TM-meeting-PRD.md`: product requirements and acceptance criteria
- `planning/TM-meeting-wireframes.md`: screen layouts
