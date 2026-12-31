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

## First-time setup

> **Already had a copy of this repository?** Run these commands once after pulling.
> The functions' libraries no longer come with the repository.

You need Node.js (production uses version 22) and Java, which runs the local database.
From `app/`:

```bash
npm ci --prefix functions
```

```bash
npm ci
```

The first installs the functions' libraries; the second installs the Firebase CLI and
the test tools. Then start the app with invented data, away from the real project:

```bash
npm run emulators
```

See [Test the whole app locally](#test-the-whole-app-locally) for how to use it.

## Run locally

You need Python 3. From the repository root:

```bash
python3 -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000).

> **The local page uses the shared cloud project `tm-meeting-companion-dev`.**
> Admin changes, votes and feedback are real. To try things safely, use
> [local test mode](#test-the-whole-app-locally) instead.

To check the connection, type `firebaseServices` in the browser console: the three
values in `status` should be `true`.

## Using the app

**Attendees** open the page and don't sign in. While the meeting is active they can
write feedback for several people on one screen, and vote for Best Speaker, Best
Evaluator and Best Table Topics Speaker on another. Voting again replaces the
earlier vote. When voting closes, the home screen shows the winners.

**Admins** open the **Admin** link or `/#admin/login` and sign in with Google.

| Step | What happens |
|---|---|
| Members | Add, edit or deactivate members; they can't be deleted |
| Meeting setup | Choose who has each role, or leave it "Not filled". Each speaker has one evaluator. For Table Topics, choose a member or "Guest" and type the name; the next slot opens by itself |
| Start meeting | Opens feedback and voting |
| Close Voting | Stops votes and shows the winners to everyone; if there is a tie, you choose first. Feedback stays open |
| Finish Meeting | Closes feedback, and voting if it is still open |
| Reset | Clears the meeting for the next one; saved feedback is kept |

Participant names are public to anyone with the link. Member emails are visible
only to admins.

**Not built yet:** feedback emails. Feedback is saved in the database, but nobody can
read it in the app. First the club must define the email service:

| Option | Needs |
|---|---|
| A Gmail account for the club (suggested) | 2-step verification and an app password, stored as a Firebase secret |
| A service such as Brevo | A domain the club owns; `github.io` can't be used |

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

Do the [first-time setup](#first-time-setup), then from `app/`:

| Command | What it does |
|---|---|
| `npm test` | Unit tests, plus the `MAP.md`, `SCREEN.md` and `AGENTS.md` checks |
| `npm run test:rules` | Tests `firestore.rules` in a local emulator |

Tests never touch the cloud project. Never put real names, emails or UIDs in the
repository.

### Test the whole app locally

Do the [first-time setup](#first-time-setup), then from `app/`:

```bash
npm run emulators
```

Then open [http://localhost:8001](http://localhost:8001). Sign-in, the database, the
rules and the functions all run on your computer with invented data, so nothing
reaches the cloud project. A yellow bar confirms that you are in local test mode.

- **Admin:** press **Sign in with Google** and choose **Local Admin**. Choose **Not An
  Admin** to see what other accounts get.
- **Meeting:** it starts Ready, with every role assigned. Press **Start meeting**.
- **More voters:** each browser is one voter. Use a private window or another browser.
- **See the data:** open [http://localhost:4000/firestore](http://localhost:4000/firestore).
- **Stop:** press Ctrl+C. Everything is erased, and the next start is clean.

You need internet for the first start, to load the page and to sign in, because some
libraries are downloaded. Node.js versions other than 22 show a warning.
The real Google sign-in window and the cloud project's settings can't be tested here.

`npm run test:rules` can't run at the same time, because it uses the same port.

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
