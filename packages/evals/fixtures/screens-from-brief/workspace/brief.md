# Meeting room booking

Office staff book meeting rooms from one page. Write three screens in
`screens.md`, with these block ids.

## `rooms`: the room list

A window titled Meeting rooms. A heading "Today, 14 May" with a primary
"Book a room" button beside it. Below, a table with the columns Room,
Capacity, Equipment and Status:

| Room    | Capacity | Equipment   | Status           |
| ------- | -------- | ----------- | ---------------- |
| Juniper | 4        | Screen      | Free             |
| Larch   | 8        | Screen, cam | Booked until 3pm |
| Rowan   | 12       | Projector   | Free             |

## `book-room`: the booking dialog

A dialog titled Book a room. Fields: Room (a dropdown, Juniper chosen), Date
(14 May), Start (a dropdown, 2:00 pm chosen), Duration (radio buttons: 30
min, 1 hour chosen, 2 hours) and Attendees (a number, 3). A note in grey
text says rooms are released when nobody checks in within 10 minutes. The
buttons are Cancel and a primary Book.

## `rooms-booked`: the list after booking

The room list again, changed only as follows: a success notice above the
table reads "Juniper is booked for 2:00 pm to 3:00 pm." with an Undo link,
and Juniper's status reads "Booked until 3pm".
