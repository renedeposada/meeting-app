# Meeting Companion

A lightweight meeting companion that helps organizations simplify
participation and administration. The current prototype focuses on collecting
participant feedback, conducting votes, viewing results, managing meeting
participants, and preparing consolidated feedback. It uses sample data for
Doral Toastmasters as the initial organization configuration; the organization
name is meeting data, not the product identity.

The product vision is broader than this first MVP and may eventually include
attendance, agendas, meeting preparation, additional voting formats, and other
participation tools. These are exploratory possibilities, not commitments or
features implemented by this prototype.

The prototype is built with plain HTML, CSS, and JavaScript, with no framework,
build step, or package dependencies. Its neutral colors and layouts are
intended for use by different organizations. The Firebase JavaScript SDK is
loaded from Google's CDN to initialize the development project's App, Auth,
and Firestore services.

## Run locally

From the repository root, run:

```bash
python3 -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000). If port 8000 is in use,
choose another port, for example `python3 -m http.server 8001`.
Open the browser developer console and check `firebaseServices` as described
below. When the app is deployed on GitHub Pages, open the deployed page, inspect
the browser developer console, and check the same object and initialization
messages.

Alternatively, run `npm run serve` from the `app/` directory. Python 3 is
required for both commands.

Run the regression tests with `npm test` from the `app/` directory
(requires Node.js).

## Prototype

The attendee home screen reflects the current meeting and links to feedback
forms and voting categories for Best Speaker, Best Evaluator, and Best Table
Topics Speaker. A new meeting is Ready until an Admin configures and starts it.
Use the **Admin** link or `/#admin/login` to access meeting control, members,
setup, and results. Admins sign in with Google; attendees do not need an
account.

Use **Participant view** in the admin header to return to the meeting without
signing out. The **Admin** link returns signed-in admins to the dashboard;
**Sign out** ends the Firebase session.

Admins can update members and meeting participants, view shared voting results
and the feedback recorded in the current browser session, and start, finish, or
reset the meeting. **Close Voting** stops votes, counts them, and saves the
winners while feedback stays open. Finishing the meeting does the same if voting
is still open. To select multiple members in meeting setup, use Ctrl/Command-click.
Enter each guest on a separate line. Reset clears the persisted meeting
configuration and this browser session's feedback, and starts a new vote count.

The current meeting configuration is shared through Firestore and survives
refreshes. Persistent written feedback is implemented through a trusted
Firebase Cloud Functions endpoint; live deployment remains separate from this
repository's GitHub Pages frontend. Votes are stored in Firestore through a
second function, `submitVote`. Consolidated feedback email delivery is not implemented.

## Firebase development foundation

The client initializes Firebase project `tm-meeting-companion-dev` through the
Firebase Web compat SDK loaded from Google's CDN. The Firebase App,
Authentication, and Cloud Firestore instances are exposed through
`window.firebaseServices`. Initialization itself does not write Firestore. The
attendee app reads the public-safe current meeting; Admin authorization reads
only the signed-in user's Admin document. An authorized Admin can then access
that club's private member directory and manage its current meeting.
In the browser developer console, inspect `firebaseServices` and confirm
`projectId` is `tm-meeting-companion-dev` and all three entries in `status` are
`true`. The bootstrap also logs each successful initialization.

The development Firebase Console has Google Authentication enabled, and the
Admin sign-in uses that provider. The repository rules must be published before
the client can read an authorization document, member directory, or current
meeting. Firestore contains Admin authorization documents, member records, and
the current meeting configuration. Feedback and votes are written only by Cloud
Functions. Do not add real member information or email addresses to this
repository. Keep any future production Firebase project separate from the
development project.

GitHub Pages remains the frontend host; Firebase Hosting is not used. Firebase
initialization failures are logged to the developer console without preventing
the attendee app from loading.

## Admin sign-in and authorization

Google Sign-In authenticates Admins with Firebase Authentication. Attendees
remain unauthenticated. Authentication alone does not grant Admin access: the
client retrieves only `clubs/{clubId}/admins/{uid}`, using the authenticated
Firebase UID. The initial development club ID is `doral`. Access requires the
document to contain Boolean `active: true` and String `role: "admin"`.
Firebase Authentication's default browser persistence restores the sign-in
after a refresh, and the authorization document is checked again on restore.

The client never creates, updates, deletes, or lists Admin documents. A trusted
Firebase project owner must create the initial Admin document manually after
the user signs in once. The user's Firebase UID can be found in Firebase
Console under **Authentication → Users**. Create a Firestore document at
`clubs/doral/admins/{uid}` (replace `{uid}` with the user's UID), with:

```text
active: true   (Boolean)
role: "admin"   (String)
```

Do not add personal email addresses or actual UIDs to repository documentation.
To authorize another Admin, repeat the process for that user's UID. The client
does not provide self-service enrollment.

The repository's [firestore.rules](firestore.rules) allows an authenticated
user to get only their own Admin document when it contains Boolean
`active: true` and String `role: "admin"`. It denies listing Admins and all
client-side creation, update, and deletion. Member documents are readable,
creatable, and updatable only by an Admin whose active Admin document belongs
to that same club; member deletion and unrelated Firestore paths remain denied.
The rules also allow public reads of the validated current meeting and its
referenced safe participant documents, while denying participant listing and
all attendee writes. Adding this file does not publish rules to Firebase. A
trusted project owner must open the development project in Firebase Console,
go to **Firestore Database → Rules**, replace the rules with the contents of
`firestore.rules`, and select **Publish** before Admin authorization, member
directory access, and attendee meeting sync can work. No rules deployment
workflow is configured in this repository.

To verify locally, start the static server as described above, open
`http://localhost:8000/#admin/login`, and select **Sign in with Google**. The
first sign-in creates/restores the Firebase Authentication user but will not
grant Admin access until its Admin document exists. Copy that user's UID from
**Authentication → Users**, create the document and fields above, then refresh
the page. An authorized Admin reaches the existing dashboard; a signed-in
account without a valid Admin document sees an access-denied message and can
sign out. Repeat the same steps on the GitHub Pages site after confirming that
`localhost` and `renedeposada.github.io` are Firebase Authentication authorized
domains.

The admin Feedback view still uses in-memory data. Keep production
Firebase projects separate from `tm-meeting-companion-dev`.

## Persistent member directory (Phase 3A)

The Admin Members section stores club member records in:

```text
clubs/{clubId}/members/{memberId}
```

For the initial club, the path is `clubs/doral/members/{memberId}`. Firestore
generates each `memberId`; email addresses are data fields, never document IDs.
Each document contains exactly:

```text
name: String
email: String
active: Boolean
createdAt: Timestamp
updatedAt: Timestamp
```

Only a signed-in user whose `clubs/{clubId}/admins/{uid}` document has
`active: true` and `role: "admin"` can list, read, create, or update members in
that club. Rules validate the document shape and types, preserve `createdAt`
on updates, and prohibit deletion. Deactivated member records remain in the
directory and can be reactivated. Authentication users and club member records
are separate: adding a member does not create an Authentication user.
The app trims and validates names and email addresses and warns about
case-insensitive duplicate email addresses within the club.

The directory loads only in the authenticated Admin Members and Meeting Setup
views. Member emails are not stored in `AppState`, used by attendee rendering,
or included in the public meeting participant projection. An empty Firestore
directory is shown as empty; the app never copies sample members into Firestore.

## Persistent current meeting (Phase 3B)

Each club has one current meeting at:

```text
clubs/{clubId}/publicMeeting/current
```

The parent document stores meeting status, revision, and role-qualified
participant document references. Public-safe participant records are stored in
its `participants` subcollection and contain only a participant ID, display
name, guest flag, and meeting revision. Roles come from the lists in the
parent document. Attendees can read the
current meeting and only participant records referenced by it; they cannot
list participant documents, read member records, or access Admin-only data.
Participant display names are publicly visible to anyone accessing the
permanent club URL. Member email addresses are never copied to either public
meeting path.

Authorized Admins save setup and change the Ready -> Active -> Finished
lifecycle using transactions that update the meeting and participant records
atomically. Participant `meetingRevision` values must match the current
meeting's revision; clients and Security Rules reject stale participant
records, so they are not displayed as current. Reset returns the current
meeting to Ready and removes its participant records while preserving the club
and member directory. The participant URL does not change. The current setup supports up to 3 Prepared
Speakers, 10 Evaluators, and 10 Table Topics participants per meeting; these
are application and Security Rules bounds.

Meeting persistence is enforced by [firestore.rules](firestore.rules). The
rules are not deployed automatically. A trusted project owner must review and
manually publish them in Firebase Console before using the persistent current
meeting. The rules tests use only the local Firestore Emulator and a demo
project ID; tests do not create or change live Firebase documents.

### Publish and verify the member rules

1. In Firebase Console, open project `tm-meeting-companion-dev`.
2. Open **Firestore Database → Rules**.
3. Replace the rules with the repository's [firestore.rules](firestore.rules)
   and select **Publish**. This preserves the self-read-only Admin rule and
   adds only club-Admin access to the matching members subcollection.
4. Sign in through `/#admin/login` with a Google account that has an active
   `clubs/doral/admins/{uid}` document.
5. Open **Members**. A new directory displays “No members have been added yet.”
   Add a synthetic development-only record, edit it, and toggle its Active
   status to verify persistence after refresh. The app deliberately has no
   delete action; a trusted project owner can remove test data directly in
   Firebase Console.
6. Never use a real member's details in repository files or automated tests.

The automated rules tests use only the local Firestore Emulator and a demo
project ID. From `app/`, run `npm run test:rules`. The regular application test
suite remains `npm test`.

## Persistent feedback (Phase 4A)

Written feedback is stored at `clubs/{clubId}/feedback/{feedbackId}` by the
trusted `submitFeedback` Cloud Function. Documents contain the club ID,
meeting generation, recipient member ID and role, positive feedback,
improvement suggestion, optional voluntary sender name, server timestamp, and
`deliveryStatus: pending`. The optional sender name is never identity-verified.
Attendees do not authenticate, and recipient email addresses are never copied
into feedback documents.

The public Firestore structure uses `meetingGeneration` separately from
configuration `revision`. Ordinary setup and status changes preserve the
generation. Reset advances the generation and clears the public participant
configuration, while feedback documents remain in Firestore for future email
delivery. A delayed or replayed submission that names an old generation is
rejected.

The browser posts only a strict allowlist: club ID, meeting generation,
recipient ID, feedback text, optional sender name, and a retry request ID.
The function independently validates the club and payload, verifies that the
meeting is Active, resolves recipient eligibility against the current public
meeting, and writes inside a Firestore transaction. The feedback
document ID is derived from the request ID, so a retry finds the saved feedback
instead of creating a copy. Direct public Firestore reads and writes to feedback
are denied by `firestore.rules`; the Admin SDK bypass is available only to the
trusted server endpoint.

The lightweight abuse controls are payload limits, strict fields, eligible
recipient checks, distributed Firestore rate limiting, and duplicate-request
handling. A new submission is limited to 60 accepted requests per 10-minute
window per club and an IP-derived SHA-256 identifier. The identifier is not
the raw IP and is stored only in short-lived rate-limit documents. Retrying the
same valid request ID bypasses the rate counter and returns the feedback already
saved. Separate submissions may still use separate secure request
IDs.

The 60-request limit leaves room for normal activity and shared Wi-Fi/public-IP
use. It is not a promise of perfect anonymous abuse prevention, and it does not
add attendee accounts or persistent attendee identities. Rate-limit
documents expire after 10 minutes. Configure Firestore TTL for
`clubs/*/feedbackRateLimits/*/expiresAt` in Firebase Console before deployment.
The TTL policy and field names must match; TTL does not delete feedback.

Browser request IDs use `crypto.randomUUID()` or `crypto.getRandomValues()` and
fail visibly if neither secure API is available. They remain stable for retries
of the same open feedback form. Submissions reject invalid JSON, wrong content
types, payloads above 16 KiB, unsupported fields, internal timestamp fields,
and unexpected HTTP methods. Unexpected server failures return a generic public
error while technical details remain in server logs.

The function runs in `us-central1` with 256 MiB memory, a 10-second timeout,
concurrency 80, minimum instances zero, and maximum instances five. The chosen
region should remain consistent with the existing Firestore database region,
which is a Firebase Console setting and is not guessed by this repository.
Minimum zero avoids idle billing; maximum five bounds isolated meeting cost.

CORS is restricted to configured approved origins, GitHub Pages
`https://renedeposada.github.io`, localhost/loopback development URLs, and
HTTPS GitHub Codespaces domains. Set the comma-separated
`APPROVED_FEEDBACK_ORIGINS` function environment variable for additional
approved production domains. CORS remains an access-control convenience rather
than authentication or abuse prevention.

Firebase App Check is not enabled or enforced in this repository. It should be
evaluated separately after the frontend provider, supported platforms, and
trusted function verification are configured. Enforcement should not be enabled
before emulator and browser testing; the remaining anonymous abuse risk should
be documented and accepted or mitigated through App Check at deployment.

Finish Meeting closes submissions and preserves feedback. Reset does not delete
feedback or rate-limit records; TTL cleanup applies only to rate-limit records. Feedback becomes eligible for cleanup only after a later
delivery phase confirms actual delivery; there is no permanent feedback archive
or history UI.

### Votes

Votes are stored at `clubs/{clubId}/votes/{voteId}` by the `submitVote` Cloud
Function, which shares the origin checks and limits above but allows about
300 votes per 10-minute window. Each browser has one vote per award, and voting again
replaces it. Admins read votes to see results; attendees cannot. See
[SCHEMA.md](SCHEMA.md) for the fields and winner slots.

### Local Functions emulator

The development frontend uses the deployed development endpoint by default:

```text
https://us-central1-tm-meeting-companion-dev.cloudfunctions.net/submitFeedback
```

The configured endpoint is available as
`window.firebaseServices.feedbackEndpoint`, and the voting one, which ends in
`submitVote`, as `voteEndpoint`. For Emulator testing, open the static
app with `?feedbackMode=emulator`, or set
`window.firebaseServices.feedbackMode = "emulator"` before loading
`app/public/firebase.js`. Emulator mode selects:

```text
http://127.0.0.1:5001/tm-meeting-companion-dev/us-central1/submitFeedback
```

Emulator mode does not require a Codespaces hostname check and does not route
Codespaces or GitHub Pages traffic to the emulator unless explicitly selected.
The deployed development endpoint is used for Codespaces and GitHub Pages.

From `app/functions/`, install dependencies and start the local emulators from
the repository root:

```bash
npm install
cd ../..
firebase emulators:start --project tm-meeting-companion-dev
```

With Emulator mode explicitly selected, the browser `feedbackEndpoint` points
to `http://127.0.0.1:5001/tm-meeting-companion-dev/us-central1/submitFeedback`.
The static app can continue to run on port 8000 while the Functions emulator
handles submissions. Verify the active selection in browser DevTools with
`window.firebaseServices.feedbackMode` and
`window.firebaseServices.feedbackEndpoint`.

### Deployment requires explicit approval

Cloud Functions commonly require the Firebase Blaze billing plan. This
implementation does not enable billing, deploy services, or alter the live
Firebase project. Before deployment, a project owner should review costs and
run emulator tests, then manually deploy:

```bash
firebase deploy --only functions:submitFeedback,functions:submitVote,firestore:rules --project tm-meeting-companion-dev
```

After deployment, the browser bootstrap selects the deployed HTTPS endpoint
automatically in development and GitHub Pages modes. It may be inspected as
`window.firebaseServices.feedbackEndpoint`. Do not place Admin SDK credentials
or service-account keys in GitHub Pages JavaScript.

Before deployment, configure Firestore TTL in Firebase Console for:

- `clubs/{clubId}/feedbackRateLimits/{rateLimitId}.expiresAt`

If a future production origin is needed, set the
`APPROVED_FEEDBACK_ORIGINS` function environment variable as a comma-separated
origin allowlist. Configure App Check separately if it is selected for
deployment; do not enable enforcement before the frontend provider is ready.

## Project structure

```text
index.html                     # Entry point
app/
  package.json                 # Local server scripts
  functions/
    package.json               # Firebase Admin/Functions dependencies
    index.js                   # Trusted feedback and vote submission endpoints
  public/
    styles.css                 # Styling
    firebase.js                # Firebase app, Auth, and Firestore initialization
    adminAuth.js               # Google sign-in and club-scoped Admin authorization
    memberService.js           # Authorized, club-scoped Firestore member operations
    meetingService.js          # Public-safe current meeting and Admin writes
    feedbackService.js         # Trusted persistent feedback submission client
    voteService.js             # Vote submission and Admin vote reading
    data.js                    # Synthetic in-memory meeting demo; no member directory
    state.js                   # In-memory application state
    router.js                  # Hash-based navigation
    app.js                     # Application controller
    pages/                     # Attendee and admin page rendering
planning/
  TM-meeting-PRD.md            # Product requirements
  TM-meeting-wireframes.md     # Wireframe specifications
.github/
  copilot-instructions.md      # PRD and wireframes for Copilot
firestore.rules                # Admin, member-directory, and meeting access rules
firebase.json                 # Local Firestore Emulator configuration for rules tests
```

Edit [`app/public/data.js`](app/public/data.js) to change the sample data.
The [PRD](planning/TM-meeting-PRD.md) and
[wireframes](planning/TM-meeting-wireframes.md) describe the intended product;
they are not a guarantee that every feature is implemented.

## GitHub Pages

In the repository's Pages settings, select **Deploy from a branch** and publish
the desired branch from **/ (root)**. The root entry point uses relative asset
paths so it also works under a GitHub Pages project subpath. This publishes a
static app with Firebase-backed Admin authentication and current meeting
configuration; Firebase Hosting is not used. The admin
Feedback view remains local to each browser session.
