# Meeting Companion

A mobile-first web app that helps a Toastmasters club run its meetings. Attendees
vote and send written feedback from their phones; an admin sets up and controls
the meeting. Doral Toastmasters is the first club.

It is plain HTML, CSS and JavaScript with no build step. GitHub Pages serves the
site, and Firebase provides admin sign-in, the database and two Cloud Functions.

Live site: <https://renedeposada.github.io/meeting-app/>

| Document | What it covers |
|---|---|
| [MAP.md](MAP.md) | Where everything is and what each file does |
| [SCREEN.md](SCREEN.md) | Every screen: status, access, inputs and outputs |
| [SCHEMA.md](SCHEMA.md) | Data types, access and rules |
| [AGENTS.md](AGENTS.md) | Feature status, architecture and rules for changes |
| [PRD](planning/TM-meeting-PRD.md) and [wireframes](planning/TM-meeting-wireframes.md) | The intended product; not everything in them is built |

## Run locally

You need Python 3. From the repository root:

```bash
python3 -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000).

> **The local page uses the shared cloud project `tm-meeting-companion-dev`.**
> Admin changes, votes and feedback are real.

To check the connection, type `firebaseServices` in the browser console: the three
values in `status` should be `true`.

## Using the app

**Attendees** open the page and don't sign in. While the meeting is active they can
write feedback for several people on one screen, and vote for Best Speaker, Best
Evaluator and Best Table Topics Speaker on another. Voting again replaces the
earlier vote.

**Admins** open the **Admin** link or `/#admin/login` and sign in with Google.

| Step | What happens |
|---|---|
| Members | Add, edit or deactivate members; they can't be deleted |
| Meeting setup | Choose who has each role. Ctrl/Command-click selects several members; write one guest per line |
| Start meeting | Opens feedback and voting |
| Close Voting | Stops votes and saves the winners; feedback stays open |
| Finish Meeting | Closes feedback, and voting if it is still open |
| Reset | Clears the meeting for the next one; saved feedback is kept |

Participant names are public to anyone with the link. Member emails are visible
only to admins.

**Not built yet:** feedback emails. Feedback is saved, but the admin Results screen
shows only what was sent from that same browser session.

## Give someone admin access

Signing in with Google is not enough: the person also needs an admin record. Only
someone with access to the Firebase project can create it.

1. The person signs in once at `/#admin/login`. They will see that the account
   is not authorized.
2. In Firebase Console, open **Authentication → Users** and copy their UID.
3. In Firestore, create the document `clubs/doral/admins/{uid}` with:

   | Field | Type | Value |
   |---|---|---|
   | `active` | Boolean | `true` |
   | `role` | String | `admin` |

4. The person refreshes the page.

If Google sign-in fails on a new address, add its domain to the authorized domains
in Firebase Authentication.

## Tests

You need Node.js, and Java for the rules tests. From `app/`:

| Command | What it does |
|---|---|
| `npm install` | Installs the test tools; needed for the rules tests |
| `npm test` | Unit tests, plus the `MAP.md`, `SCREEN.md` and `AGENTS.md` checks |
| `npm run test:rules` | Tests `firestore.rules` in a local emulator |

Tests never touch the cloud project. Never put real names, emails or UIDs in the
repository.

### Run the functions locally

Needs the Firebase CLI, Node.js 22 and Java. From the repository root:

```bash
npm install --prefix app/functions
```

```bash
firebase emulators:start --project tm-meeting-companion-dev
```

Then open the page with `?feedbackMode=emulator`. Feedback and votes go to the
local functions, but sign-in and the meeting still come from the cloud. The local
functions look for the meeting in the local database, which starts empty, so they
reject everything until you create a matching meeting there.

## Deployment

Nothing in Firebase deploys automatically. It needs access to the project and
**explicit approval from its owner**. Cloud Functions may require the paid Blaze plan.

Deploy in this order, with no meeting active:

1. Functions:

   ```bash
   firebase deploy --only functions:submitFeedback,functions:submitVote --project tm-meeting-companion-dev
   ```

2. Rules, or paste [firestore.rules](firestore.rules) into **Firestore Database →
   Rules** in the console and select **Publish**:

   ```bash
   firebase deploy --only firestore:rules --project tm-meeting-companion-dev
   ```

3. Website: merge into `main`. GitHub Pages publishes it automatically.

Set up once in Firebase:

- **Automatic cleanup:** add a Firestore TTL policy on `expiresAt` for the
  `feedbackRateLimits` collection group. Without it, old counters are never deleted.
- **Other websites:** the functions accept requests from GitHub Pages
  (`renedeposada.github.io`), localhost and GitHub Codespaces. To allow more, set
  the `APPROVED_FEEDBACK_ORIGINS` environment variable, separated by commas.

Use a separate Firebase project for production.

## Known limits

- Attendees are anonymous, so abuse protection is basic: size and field checks, and
  a limit per connection. Sender names are not verified.
- One vote per browser is not one vote per person.
- Firebase App Check is not enabled.
