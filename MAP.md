# Project map

Where everything is and what each file does.

> Update this file in the same commit as any file you add, move, rename or
> delete. `npm test` fails if a file is missing here or a link is broken.

## Overview

```text
index.html           Entry point
app/
  public/            Frontend: services, state and navigation
    pages/           Screens
  functions/         Backend: Cloud Functions
  scripts/           Helper commands
  tests/             Automated tests
firestore.rules      Who can read or write each type of data
planning/            Intended product, not what is built
```

## Frontend

| File | Purpose |
|---|---|
| [index.html](index.html) | Entry point; loads the scripts in dependency order |
| [app.js](app/public/app.js) | Starts the app, draws the current screen and listens to the meeting |
| [router.js](app/public/router.js) | Chooses the screen from the URL hash |
| [state.js](app/public/state.js) | In-memory state, and what this browser already sent; also counts votes and finds winners |
| [data.js](app/public/data.js) | Sample meeting and the three awards; edit it to change the sample data |
| [styles.css](app/public/styles.css) | Styling |

### Services

| File | Purpose |
|---|---|
| [firebase.js](app/public/firebase.js) | Connects to Firebase, or to the local emulators in test mode |
| [adminAuth.js](app/public/adminAuth.js) | Google sign-in and the admin check |
| [memberService.js](app/public/memberService.js) | Reads and saves members, for admins |
| [meetingService.js](app/public/meetingService.js) | Reads the current meeting; admins save setup, status and winners |
| [feedbackService.js](app/public/feedbackService.js) | Sends feedback |
| [voteService.js](app/public/voteService.js) | Sends votes; admins read them |

### Screens

| File | Purpose |
|---|---|
| [attendeePage.js](app/public/pages/attendeePage.js) | Attendee home, and messages shared by the two forms |
| [feedbackPage.js](app/public/pages/feedbackPage.js) | Feedback form for the whole meeting |
| [votingPage.js](app/public/pages/votingPage.js) | Voting form with the three awards |
| [adminLoginPage.js](app/public/pages/adminLoginPage.js) | Admin sign-in |
| [adminDashboardPage.js](app/public/pages/adminDashboardPage.js) | Meeting control, members, setup, feedback and results |

## Backend and Firebase

| File | Purpose |
|---|---|
| [functions/index.js](app/functions/index.js) | The `submitFeedback` and `submitVote` functions |
| [functions/package.json](app/functions/package.json) | Function dependencies |
| [functions/package-lock.json](app/functions/package-lock.json) | Exact dependency versions; generated |
| [firestore.rules](firestore.rules) | Access control and schema checks |
| [firebase.json](firebase.json) | Rules, functions and emulator configuration |

## Tests and tools

`npm test` runs every `*.test.cjs` file. `npm run test:rules` runs the rules tests.

| File | Purpose |
|---|---|
| [adminAuth.test.cjs](app/tests/adminAuth.test.cjs) | Admin sign-in and access check |
| [adminRoutes.test.cjs](app/tests/adminRoutes.test.cjs) | Protected admin screens and live meeting updates |
| [agentsSync.test.cjs](app/tests/agentsSync.test.cjs) | The Copilot copy matches `AGENTS.md` |
| [feedbackSubmission.test.cjs](app/tests/feedbackSubmission.test.cjs) | Feedback, in the browser and the function |
| [firebase.test.cjs](app/tests/firebase.test.cjs) | Firebase start-up and function addresses |
| [firestoreRules.emulator.cjs](app/tests/firestoreRules.emulator.cjs) | `firestore.rules`, in the local emulator |
| [forms.test.cjs](app/tests/forms.test.cjs) | Feedback, voting and sign-in forms |
| [map.test.cjs](app/tests/map.test.cjs) | This file lists every project file |
| [meetingService.test.cjs](app/tests/meetingService.test.cjs) | Reading and saving the meeting |
| [meetingUi.test.cjs](app/tests/meetingUi.test.cjs) | Meeting setup, control and results screens |
| [memberAdminUi.test.cjs](app/tests/memberAdminUi.test.cjs) | Members screen |
| [memberService.test.cjs](app/tests/memberService.test.cjs) | Reading and saving members |
| [navigation.test.cjs](app/tests/navigation.test.cjs) | Links and what each screen shows |
| [screens.test.cjs](app/tests/screens.test.cjs) | `SCREEN.md` lists every screen and button |
| [state.test.cjs](app/tests/state.test.cjs) | State, vote counts and winners |
| [voting.test.cjs](app/tests/voting.test.cjs) | Voting, in the browser and the function |
| [localApp.js](app/scripts/localApp.js) | Serves the app for `npm run emulators` |
| [seedEmulators.js](app/scripts/seedEmulators.js) | Invented accounts, members and meeting for the emulators |
| [syncAgents.js](app/scripts/syncAgents.js) | Copies `AGENTS.md` to the Copilot file |
| [package.json](app/package.json) | Commands and test dependencies |
| [package-lock.json](app/package-lock.json) | Exact dependency versions; generated |

## Documents

| File | Purpose |
|---|---|
| [README.md](README.md) | Setup, using the app, admin access, tests and deployment |
| [SCREEN.md](SCREEN.md) | Every screen: status, access, inputs and outputs |
| [SCHEMA.md](SCHEMA.md) | Data types, access and rules |
| [MAP.md](MAP.md) | This file |
| [AGENTS.md](AGENTS.md) | Instructions for AI tools |
| [CLAUDE.md](CLAUDE.md) | Makes Claude Code read `AGENTS.md` |
| [copilot-instructions.md](.github/copilot-instructions.md) | Generated copy of `AGENTS.md` for GitHub Copilot; never edit it |
| [TM-meeting-PRD.md](planning/TM-meeting-PRD.md) | Product requirements |
| [TM-meeting-wireframes.md](planning/TM-meeting-wireframes.md) | Screen layouts |
| [LICENSE](LICENSE) | License |
| [.gitignore](.gitignore) | Files Git ignores |
