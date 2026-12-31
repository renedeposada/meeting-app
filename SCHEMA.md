# Data schema and rules

What data the app keeps, its shape, and who can read or change it.

> Update this file in the same commit as any change to a data shape or rule.
> The code is the source of truth: [firestore.rules](firestore.rules) for admins,
> members, meetings and participants; [submitFeedback](app/functions/index.js)
> for feedback and its control records; [state.js](app/public/state.js) for votes.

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
    CLUB ||--o{ FEEDBACK_REQUEST : "feedbackRequests/{hash}"
    CLUB ||--o{ RATE_LIMIT : "feedbackRateLimits/{ipHash}"
    MEETING ||--o{ PARTICIPANT : "participants/{id}"
    MEMBER |o--o{ PARTICIPANT : "takes a role as"
    MEMBER ||--o{ FEEDBACK : "receives"
    FEEDBACK ||--o| FEEDBACK_REQUEST : "has a receipt for 24 hours"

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
        evaluators list "max 10 participant IDs"
        tableTopicsParticipants list "max 10 participant IDs"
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
    FEEDBACK_REQUEST {
        feedbackId string
        meetingGeneration integer
        payloadHash string
        createdAt timestamp
        expiresAt timestamp "after 24 hours"
    }
    RATE_LIMIT {
        count integer "max 60 per window"
        windowStartAt timestamp
        expiresAt timestamp "after 10 minutes"
    }
```

**Votes are not in Firestore.** They exist only in the voter's browser memory and
are lost on refresh: `id`, `categoryId` (`best-speaker`, `best-evaluator` or
`best-table-topics`), `candidateId`, `candidateName`, `timestamp`.

## Who can access what

```mermaid
flowchart LR
    Attendee["Attendee<br/>no sign-in"]
    Admin["Club admin<br/>Google sign-in"]
    Function["submitFeedback<br/>function"]

    subgraph Rules["Checked by firestore.rules"]
        Admins[(admins)]
        Members[(members)]
        Meeting[("publicMeeting/current<br/>+ participants")]
    end
    subgraph Server["Closed to every browser"]
        Feedback[(feedback)]
        Control[("feedbackRequests<br/>feedbackRateLimits")]
    end

    Attendee -->|read| Meeting
    Attendee -->|send feedback| Function
    Admin -->|read own record| Admins
    Admin -->|read, create, update| Members
    Admin -->|read, write| Meeting
    Function -->|read| Meeting
    Function -->|write| Feedback
    Function -->|read, write| Control
```

| Data | Read | Create | Update | Delete |
|---|---|---|---|---|
| `admins` | Own active record | Console only | Console only | Console only |
| `members` | Club admin | Club admin | Club admin | Nobody |
| `publicMeeting/current` | Everyone | Club admin | Club admin | Nobody |
| `participants` | Everyone, if in the current meeting | Club admin | Club admin | Club admin, once out of the meeting |
| `feedback` | Nobody | Function | Nobody | Nobody |
| `feedbackRequests` | Function | Function | Nobody | Automatic expiry |
| `feedbackRateLimits` | Function | Function | Function | Automatic expiry |

- A **club admin** has a record in that club with `active: true` and `role: "admin"`.
- Any path not listed is blocked for browsers.
- The function and the Firebase Console bypass `firestore.rules`.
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
    [*] --> ready
    ready --> active: Start meeting
    active --> finished: Finish Meeting
    finished --> ready: Reset, meetingGeneration +1
```

- `revision` starts at 1 and goes up by exactly 1 on each change, so two admins
  can't overwrite each other.
- `meetingGeneration` can go up only when the meeting becomes `ready` and empty.
- `meetingGeneration` may be missing in older records.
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
| Evaluator | No | No | Best Evaluator |
| Table Topics Speaker | Yes | No | Best Table Topics Speaker |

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
    Eligible -->|Yes| Rate{60 or fewer in 10 min<br/>for this IP and club?}
    Rate -->|No| Reject
    Rate -->|Yes| Save([Saved as pending])
```

- It points to the member, not the participant, because reset removes
  participants. Guests can't receive feedback.
- `role` is one of the four roles that get feedback. It is kept because reset
  clears the meeting's lists.
- Older feedback may have `recipientId`, a participant document ID that ends with
  the member ID, instead of `memberId` and `role`.
- At least one of `positive` or `improvement` must be filled in.
- `senderName` is `null` unless the attendee adds it; it is never verified.
- Reset does not delete feedback.
