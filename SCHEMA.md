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
    CLUB ||--o{ ADMIN : "admins/{uid}"
    CLUB ||--o{ MEMBER : "members/{memberId}"
    CLUB ||--o| MEETING : "publicMeeting/current"
    CLUB ||--o{ FEEDBACK : "feedback/{feedbackId}"
    CLUB ||--o{ FEEDBACK_REQUEST : "feedbackRequests/{hash}"
    CLUB ||--o{ RATE_LIMIT : "feedbackRateLimits/{ipHash}"
    MEETING ||--o{ PARTICIPANT : "participants/{id}"
    MEMBER |o--o{ PARTICIPANT : "takes a role as"
    PARTICIPANT ||--o{ FEEDBACK : "receives"
    FEEDBACK ||--|| FEEDBACK_REQUEST : "has a receipt"

    ADMIN {
        boolean active "must be true"
        string role "must be admin"
    }
    MEMBER {
        string name "1-120 chars"
        string email "private, max 254 chars"
        boolean active
        timestamp createdAt "never changes"
        timestamp updatedAt
    }
    MEETING {
        string status "ready, active or finished"
        list preparedSpeakers "max 3 participant IDs"
        string toastmaster "participant ID or null"
        string topicsmaster "participant ID or null"
        string generalEvaluator "participant ID or null"
        list evaluators "max 10 participant IDs"
        list tableTopicsParticipants "max 10 participant IDs"
        integer revision "+1 on every change"
        integer meetingGeneration "+1 on reset"
        timestamp updatedAt
    }
    PARTICIPANT {
        string participantId "member:ID or guest:ID"
        string displayName "public, 1-120 chars, no at sign"
        string meetingRole "one of 6 roles"
        boolean isGuest "Table Topics only"
        integer meetingRevision "equals meeting revision"
    }
    FEEDBACK {
        string clubId
        integer meetingGeneration
        string recipientId "participant document ID"
        string positive "max 2000 chars"
        string improvement "max 2000 chars"
        string senderName "max 120 chars, null if anonymous"
        timestamp createdAt
        string deliveryStatus "always pending today"
    }
    FEEDBACK_REQUEST {
        string feedbackId
        integer meetingGeneration
        string payloadHash
        timestamp createdAt
        timestamp expiresAt "after 24 hours"
    }
    RATE_LIMIT {
        integer count "max 60 per window"
        timestamp windowStartAt
        timestamp expiresAt "after 10 minutes"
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
- The role in the document ID must match `meetingRole`.
- Saved only together with a meeting change that includes that participant.

| `meetingRole` | Guests | Gets feedback | Award |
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

- At least one of `positive` or `improvement` must be filled in.
- `senderName` is `null` unless the attendee adds it; it is never verified.
- Reset does not delete feedback.
