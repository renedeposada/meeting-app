# Data schema and rules

What data the app keeps, its shape, and who can read or change it.

> Update this file in the same commit as any change to a data shape or rule.
> The code is the source of truth: [firestore.rules](firestore.rules) for admins,
> members, meetings and participants; [submitFeedback and submitVote](app/functions/index.js)
> for feedback, votes and their rate limits.

## Overview

All Firestore data lives under `clubs/{clubId}/`. The club ID is currently always
`doral`; `clubs/doral` is only a path, with no document of its own.

```mermaid
erDiagram
    %% Fields are written name first, then type.
    CLUB ||--o{ ADMIN : "admins/{uid}"
    CLUB ||--o{ MEMBER : "members/{memberId}"
    CLUB ||--o| MEETING : "publicMeeting/current"
    CLUB ||--o{ FEEDBACK : "feedback/{feedbackId}"
    CLUB ||--o{ VOTE : "votes/{voteId}"
    CLUB ||--o{ RATE_LIMIT : "feedbackRateLimits/{id}"
    MEETING ||--o{ PARTICIPANT : "participants/{id}"
    MEMBER |o--o{ PARTICIPANT : "takes a role as"
    MEMBER ||--o{ FEEDBACK : "receives"
    PARTICIPANT ||--o{ VOTE : "gets"

    ADMIN {
        active boolean "must be true"
        role string "must be admin"
    }
    MEMBER {
        name string "1-120 chars"
        email string "private, max 254 chars"
        active boolean
        createdAt timestamp "never changes"
        updatedAt timestamp
    }
    MEETING {
        status string "ready, active or finished"
        preparedSpeakers list "max 3 participant IDs"
        toastmaster string "participant ID or null"
        topicsmaster string "participant ID or null"
        generalEvaluator string "participant ID or null"
        evaluators list "one per speaker, ID or null"
        tableTopicsParticipants list "max 10 participant IDs"
        votingClosed boolean "stops votes, feedback continues"
        bestSpeaker list "winners, null until voting closes"
        bestEvaluator list "winners, null until voting closes"
        bestTableTopics list "winners, null until voting closes"
        revision integer "+1 on every change"
        meetingGeneration integer "+1 on reset"
        updatedAt timestamp
    }
    PARTICIPANT {
        participantId string "member:ID or guest:ID"
        displayName string "public, 1-120 chars, no at sign"
        isGuest boolean "Table Topics only"
        meetingRevision integer "equals meeting revision"
    }
    FEEDBACK {
        clubId string
        meetingGeneration integer
        memberId string "who receives it"
        role string "their role in that meeting"
        positive string "max 2000 chars"
        improvement string "max 2000 chars"
        senderName string "max 120 chars, null if anonymous"
        createdAt timestamp
        deliveryStatus string "always pending today"
    }
    VOTE {
        meetingGeneration integer
        category string "one of the three awards"
        participantId string "member:ID or guest:ID"
    }
    RATE_LIMIT {
        count integer "max 300 per window"
        windowStartAt timestamp
        expiresAt timestamp "after 10 minutes"
    }
```

## Who can access what

```mermaid
flowchart LR
    Attendee["Attendee<br/>no sign-in"]
    Admin["Club admin<br/>Google sign-in"]
    Function["submitFeedback and<br/>submitVote functions"]

    subgraph Rules["Checked by firestore.rules"]
        Admins[(admins)]
        Members[(members)]
        Meeting[("publicMeeting/current<br/>+ participants")]
        Votes[(votes)]
    end
    subgraph Server["Closed to every browser"]
        Feedback[(feedback)]
        Limits[(feedbackRateLimits)]
    end

    Attendee -->|read| Meeting
    Attendee -->|send feedback, vote| Function
    Admin -->|read own record| Admins
    Admin -->|read, create, update| Members
    Admin -->|read, write| Meeting
    Admin -->|read| Votes
    Function -->|read| Meeting
    Function -->|write| Votes
    Function -->|read, write| Feedback
    Function -->|read, write| Limits
```

| Data | Read | Create | Update | Delete |
|---|---|---|---|---|
| `admins` | Own active record | Console only | Console only | Console only |
| `members` | Club admin | Club admin | Club admin | Nobody |
| `publicMeeting/current` | Everyone | Club admin | Club admin | Nobody |
| `participants` | Everyone, if in the current meeting | Club admin | Club admin | Club admin, once out of the meeting |
| `votes` | Club admin | Function | Function, when voting again | Nobody |
| `feedback` | Function | Function | Nobody | Nobody |
| `feedbackRateLimits` | Function | Function | Function | Automatic expiry |

- A **club admin** has a record in that club with `active: true` and `role: "admin"`.
- Any path not listed is blocked for browsers.
- The functions and the Firebase Console bypass `firestore.rules`.
- Automatic expiry works only if TTL is set up in the Firebase Console.

## Rules by data type

### Member

- Exactly the fields shown, with no extras.
- No spaces at the start or end of `name`; `email` must look like an email.
- `createdAt` never changes; `updatedAt` is always the server time.
- *App only:* two members can't share an email.

### Meeting

```mermaid
stateDiagram-v2
    state "active, voting open" as active
    state "active, voting closed" as closed
    [*] --> ready
    ready --> active: Start meeting
    active --> closed: Close Voting
    closed --> finished: Finish Meeting
    active --> finished: Finish Meeting
    finished --> ready: Reset, meetingGeneration +1
```

- `revision` starts at 1 and goes up by exactly 1 on each change, so two admins
  can't overwrite each other.
- `meetingGeneration` can go up only when the meeting becomes `ready` and empty.
- `evaluators` has one place per prepared speaker, in the same order: the first one
  evaluates the first speaker. A place is `null` when it isn't filled. Older meetings
  could have up to 10 without a speaker; they stay readable, the app ignores the extra
  ones, and the next change removes them.
- `votingClosed` is `false` until the admin closes voting or finishes the meeting.
  It can't reopen until reset. Feedback stays open until the meeting finishes.
- `meetingGeneration`, `votingClosed` and the winner slots may be missing in older records.
- **Winner slots** (`bestSpeaker`, `bestEvaluator`, `bestTableTopics`) change like this:

| When | Value |
|---|---|
| Voting still open | `null` |
| Voting closed, one winner | List with one participant document ID |
| Voting closed, tie not decided yet | `null`, for all three awards |
| Tie decided by the admin | List with the chosen participant |
| Voting closed, nobody voted | Empty list |
| After reset | `null` |

- Winners must be in the list of candidates for that award. Once saved, they
  can't change until reset.
- *App only:* Close Voting first stops new votes, then counts the votes and saves
  the winners. If the count fails, the slots stay `null` and the admin can retry.
  With a tie, the admin chooses one of the tied people, and then all three are saved.
- Winners are public, like the rest of the meeting. Vote counts are not. The
  home screen shows the winners as soon as they are saved.
- *App only:* the order of the states, and no person twice in the same role.

### Participant

- The document ID is `participant_{role}_{member or guest}_{id}`, so one person
  with two roles has two documents with the same `participantId`.
- The role isn't stored as a field: it comes from the meeting's lists, and the
  document ID must be in the list for its role.
- Older records may still have a `meetingRole` field. They stay readable, and the
  next meeting change removes it.
- Saved only together with a meeting change that includes that participant.

| Role | Guests | Gets feedback | Award |
|---|---|---|---|
| Prepared Speaker | No | Yes | Best Speaker |
| Toastmaster | No | Yes | None |
| Topicsmaster | No | Yes | None |
| General Evaluator | No | Yes | None |
| Evaluator | No | Yes | Best Evaluator |
| Table Topics Speaker | Yes | No | Best Table Topics Speaker |

### Vote

- `category` is `best-speaker`, `best-evaluator` or `best-table-topics`.
- The meeting must be active, with voting open and the same generation, and the
  participant must be in the list for that award. Guests can win Best Table Topics Speaker.
- The document ID is a hash of club, generation, category and a random token kept
  in the voter's browser. So each browser has one vote per award, and voting again
  replaces it. The token itself is not saved.
- One vote per browser is not one per person: another browser, or clearing its
  data, allows another vote.
- `participantId` is the person, as in the participant document.
- Limit: about 300 votes in 10 minutes per IP and club, because a club shares one
  Wi-Fi. Votes and feedback are counted separately.
- Reset does not delete votes. Results use only the current generation.

### Feedback

The function runs these checks in order and saves only if all of them pass:

```mermaid
flowchart TD
    Send([Attendee sends feedback]) --> Valid{Valid origin<br/>and fields?}
    Valid -->|No| Reject([Rejected])
    Valid -->|Yes| Repeat{Already saved with<br/>this request ID?}
    Repeat -->|Yes, same content| Same([Returns the first result])
    Repeat -->|Yes, different content| Reject
    Repeat -->|No| Active{Meeting active and<br/>same generation?}
    Active -->|No| Reject
    Active -->|Yes| Eligible{Recipient's role<br/>gets feedback?}
    Eligible -->|No| Reject
    Eligible -->|Yes| Rate{300 or fewer in 10 min<br/>for this IP and club?}
    Rate -->|No| Reject
    Rate -->|Yes| Save([Saved as pending])
```

- It points to the member, not the participant, because reset removes
  participants. Guests can't receive feedback.
- `role` is one of the five roles that get feedback, or the first of them if the
  person has several. It is kept because reset clears the meeting's lists.
- Older feedback may have `recipientId`, a participant document ID that ends with
  the member ID, instead of `memberId` and `role`.
- The document ID is made from the form's request ID, so pressing Send again
  finds the saved feedback instead of adding a copy.
- At least one of `positive` or `improvement` must be filled in.
- `senderName` is `null` unless the attendee adds it; it is never verified.
- Reset does not delete feedback.
