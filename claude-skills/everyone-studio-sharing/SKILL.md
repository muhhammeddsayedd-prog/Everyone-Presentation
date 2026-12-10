---
name: everyone-studio-sharing
description: Share an Everyone Presentation Studio presentation with a client and work with their feedback, and invite colleagues or guests to a project. Use when the person asks to send, share or make a link for the client, freeze/hold, release, rotate or revoke a link, summarise client likes, dislikes, comments or availability, reply to the client, turn feedback into cast changes, or invite people to a project. Covers share_with_client, review_digest, reply_to_client and invite_people.
---

# Client links, feedback and invitations

Follow the core rules of the `everyone-studio` skill. Everything here reaches people outside the conversation, so **confirm before creating, rotating or revoking links and before inviting**. Say exactly who gets what, for how long.

## Make a live client link

1. Confirm the lane (usually Cast Shortlist), who the link is for (use it as the `label`), and the expiry. The default is 30 days; 1–180 is allowed. "Never expires" only after the person explicitly asks for it.
2. Run a quick readiness check if it wasn't just done (`everyone-studio-slides`). Clients see the lane **live**, so unfinished work shows.
3. Create the link:
   ```
   share_with_client { workspace_id, body: { action: "create", lane, label, expires_in_days?: 30, downloads?: false, feedback_visibility?: "private" }, idempotency_key }
   ```
   - `lane` is required when creating a link (`pool`, `picked` or `final`).
   - The `url` is shown **only now**. Give it to the person straight away; it cannot be read back later, only rotated.
   - After a timeout, resend the identical call with the same key. That is safe: it does not make a second link.
   - `downloads: true` lets the client download the PDF. Off is the default; ask.
   - `feedback_visibility: "shared"` lets everyone on the link see each other's feedback. Private is the default.

Other actions need `link_id` (from `project_status.lanes[].live_links`):
- `hold`: freezes what the client sees while you keep editing. `release` makes it live again.
- `rotate`: gives a new address, and the old one stops working. Hand over the new `url`.
- `revoke`: the link stops. Add a `reason` if given. Files already downloaded cannot be recalled; say so.

If `live_links_readable` is false, this person cannot manage links. Say so rather than claiming there are none.

## Read the client's feedback

Use `review_digest { workspace_id, lane?, since? }`:
- per person: likes, dislikes, availability answers, staff picks, and the newest comments;
- `since` narrows **only the comments**; the counts stay totals.

Summarise by role: who the client liked or disliked, availability, and open comments with the author. Quote short comments exactly; don't reinterpret them.

**Feedback never changes the casting by itself.** To act on it:
1. propose the changes ("make X Main for Mother, drop Y from the Shortlist");
2. wait for the person's OK;
3. apply them with `cast_people` (`everyone-studio-casting`).

## Reply to the client

```
reply_to_client { series_id, body: { assignment_id, comment, reply_to?, visibility: "external" | "internal" }, idempotency_key }
```

- Take `series_id`, `assignment_id` and `comment_id` (for `reply_to`) from `review_digest`.
- **Set `visibility` every time:**
  - `external` is visible to the client on the link;
  - `internal` is a team-only note.
- Draft external wording and get the person's OK before sending.

Also through `reply_to_client`:
- `staff_pick: "like" | "dislike" | null`: the team's own pick next to the client's;
- `availability: "available" | "not_available" | "checking"`, plus a `note`. It shows on the lane's client links; confirm before setting it.

## Invite people to the project

```
invite_people { project_id, body: { emails: [...≤20], role: "viewer" | "editor" | "manager", access_days: 30 | access_never_expires: true, message? }, idempotency_key }
```

- **Roles:**
  - viewer sees the project;
  - editor builds and shares;
  - manager also invites.
- **Team or Guest:** @everyone.film addresses join as Team. Others join as **Guests**, who can build inside invited projects but never see the cast library or Settings.
- **The app sends no email.** Each result carries a single-use `invite_url`, valid 14 days and **shown only once**. Give each link to the person to forward, one per invitee; never mix them up.
- A `not_invited` result has a `detail` (already a member, not allowed…); report it.
- To make a fresh link for a pending invite, use `run_operation resend_project_invite`. The old link stops working.
- To manage members, use `read_operation list_project_members`, and `run_operation update_project_member` or `revoke_project_member` (destructive, so ask first).
