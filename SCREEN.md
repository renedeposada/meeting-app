# Screens

Every screen in the app: what is done, who can open it, what goes in and what
comes out.

> Update this file in the same commit as any change to a screen: its address,
> access, content, buttons, inputs or what it saves. `npm test` fails if a screen
> address or a fixed button label is missing here.

It follows the [wireframes](planning/TM-meeting-wireframes.md), which show the
planned layouts. This file describes what is built. Data fields are in
[SCHEMA.md](SCHEMA.md).

## Overview

| Screen | Address | Who | Status |
|---|---|---|---|
| [Home](#home) | `#home` | Everyone | Done |
| [Give Feedback](#give-feedback) | `#feedback` | Everyone | Done |
| [Vote](#vote) | `#vote` | Everyone | Done |
| [Admin sign-in](#admin-sign-in) | `#admin/login` | Everyone; only admins get past it | Done |
| [Meeting Control](#meeting-control) | `#admin/dashboard` | Club admin | **Partial:** no feedback emails |
| [Members](#members) | `#admin/members` | Club admin | Done |
| [Meeting Setup](#meeting-setup) | `#admin/meeting-setup` | Club admin | Done |
| [Results](#results) | `#admin/results` | Club admin | **Partial:** feedback only from this browser |

```mermaid
flowchart LR
    subgraph Attendee["Attendee, no sign-in"]
        Home <--> Feedback[Give Feedback]
        Home <--> Vote
    end
    subgraph Admin["Club admin"]
        Control[Meeting Control]
        Members
        Setup[Meeting Setup]
        Results
    end
    Home -->|Admin link| Login[Admin sign-in]
    Login -->|is an admin| Control
    Control <--> Members
    Control <--> Setup
    Control <--> Results
    Control -->|Participant view| Home
```

Every admin screen has the same menu, so an admin can go from any of them to any other.

### What attendees see in each meeting state

| Meeting | Home | Give Feedback | Vote |
|---|---|---|---|
| Ready | "The meeting is not active yet." | Closed | Closed |
| Active, voting open | Feedback and voting links | Open | Open |
| Active, voting closed | Feedback link, and "Voting is closed." | Open | Closed |
| Finished | "This meeting has finished." | Closed | Closed |

Opening a closed screen shows Home instead.

In [local test mode](README.md#test-the-whole-app-locally), every screen has a yellow
bar on top: "Local test mode: nothing is saved online".

## Attendee screens

Nobody signs in. These screens never show emails, vote counts or other people's feedback.

### Home

| | |
|---|---|
| **Shows** | The club name, one link to give feedback and one to vote |
| **Reads** | `publicMeeting/current` and its `participants`; updates by itself |
| **User enters** | Nothing |
| **Saves** | Nothing |
| **Goes to** | Give Feedback, Vote, Admin sign-in |
| **If it fails** | "Meeting information is temporarily unavailable." |

### Give Feedback

One screen for the whole meeting: everyone who can receive feedback is on it.

| | |
|---|---|
| **Shows** | Each person's name and role; tapping a name opens their two boxes |
| **Reads** | The current meeting |
| **User enters** | For one or more people: what worked well, what could help improve, or both. Their own name if they choose to add it, which applies to everything they send |
| **Saves** | One `feedback` record per person, through the `submitFeedback` function |
| **Button** | Send Feedback, once for everyone |
| **After sending** | Stays here, with "✓ Sent" next to each person |
| **If it fails** | Shows the reason next to each person it wasn't sent for. Only the unsent text stays, so they can try again |
| **Goes to** | Home |

Evaluators and Table Topics speakers aren't here; they can only get votes.

### Vote

One screen for the whole meeting: Best Speaker, Best Evaluator and Best Table Topics
Speaker are together.

| | |
|---|---|
| **Shows** | The candidates for each award, or "No candidates yet" |
| **Reads** | The current meeting |
| **User enters** | One person per award; any award can be skipped |
| **Saves** | One `votes` record per award, through the `submitVote` function, and a random token in the browser |
| **Button** | Submit Votes, once for all awards |
| **After sending** | Stays here, with "✓ Vote saved" under each award |
| **If it fails** | Shows the reason under each award that wasn't saved, and keeps the choices |
| **Goes to** | Home |

To change a vote, choose another person and submit again; only changed votes are sent.
The check marks are gone after a refresh, but the votes stay saved.

If the meeting changes while someone is on either form, what they wrote or chose stays.
It is kept only until the page is closed or refreshed, or the meeting is reset.

## Admin screens

Every screen except sign-in needs a club admin; anyone else is sent to sign-in.
`firestore.rules` also blocks the data, so hiding the screen is not the only protection.

All of them have a menu with the four sections, a **Participant view** link and a
**Sign out** button.

### Admin sign-in

| | |
|---|---|
| **Shows** | The Google button, or that the account is not authorized |
| **Reads** | The person's own `admins/{uid}` record |
| **User enters** | Their Google account, in Google's own window |
| **Saves** | Nothing in the database; the browser stays signed in |
| **Buttons** | Sign in with Google; Sign out if the account is not authorized |
| **Goes to** | Meeting Control |

### Meeting Control

| | |
|---|---|
| **Shows** | The meeting state, and whether voting is open |
| **Reads** | The current meeting; `votes` when counting |
| **User enters** | Nothing |
| **Saves** | `publicMeeting/current` and its `participants` |
| **If it fails** | Shows the reason, with Retry or Reload latest meeting when that helps |

| Button | When | What it does | Asks first |
|---|---|---|---|
| Start meeting | Ready | Opens feedback and voting | No |
| Close Voting | Active, voting open | Stops votes, counts them and saves the winners | Yes |
| Finish Meeting | Active | Closes feedback, and voting if it is still open | Yes |
| Count votes and save winners | Voting closed, but the count failed | Tries the count again | No |
| Reset for New Meeting | Finished | Clears the meeting; saved feedback is kept | Yes |

### Members

| | |
|---|---|
| **Shows** | Each member's name, email and whether they are active |
| **Reads** | `members` |
| **User enters** | Name, email and Active |
| **Saves** | `members` |
| **Buttons** | Add member, Edit, Save member, Cancel; Retry if loading fails |
| **If it fails** | Shows the reason and keeps the form |

Members can't be deleted, only made inactive.

### Meeting Setup

| | |
|---|---|
| **Shows** | Who has each role |
| **Reads** | `members` and the current meeting |
| **User enters** | Up to 3 speakers, Toastmaster, Topicsmaster, General Evaluator, up to 10 evaluators, and up to 10 Table Topics speakers, counting members and guests |
| **Saves** | `publicMeeting/current` and its `participants`; names only, never emails |
| **Buttons** | Save setup; Reload latest configuration if another admin changed it first; Retry if loading fails |
| **If it fails** | Shows the reason and keeps the form |

It can be used during the meeting, for example to add Table Topics speakers. After
voting closes, a winner can't be removed from their role until reset.

### Results

| | |
|---|---|
| **Shows** | Votes for each candidate, and the winner, tie or "No votes yet." for each award |
| **Reads** | `votes` of the current meeting, when the screen opens |
| **User enters** | Nothing |
| **Saves** | Nothing |
| **Buttons** | Refresh; Retry if loading fails |

Below the votes, it lists only feedback sent from this same browser since the page was
loaded. Admins can't read saved feedback from other people.

## Different from the wireframes

| Wireframe | Built |
|---|---|
| Sign in with email and password | Sign in with Google |
| Voting closes only when the meeting finishes | Close Voting can end it earlier |
| Add and remove evaluators and Table Topics speakers one by one | Lists with multiple selection, and one guest per line |
| Active / Inactive menu for a member | Active checkbox |
| Feedback delivery status and Retry | Not built; feedback stays pending |
| Reset is blocked while feedback is pending | Not blocked, because reset keeps the feedback |
| A separate feedback form for each person | One form for everyone in the meeting |
| A confirmation screen after sending | A check mark next to each vote and each person |
| A separate ballot for each award | One form with the three awards |
