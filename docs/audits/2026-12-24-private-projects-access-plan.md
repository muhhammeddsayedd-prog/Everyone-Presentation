# Private projects, folders and invites — build plan

Date: 2026-12-24 · Status: plan only, nothing built · Based on the 2026-12-17 audit and the owner's answers (2026-12-17, 2026-12-24).

## Goal
A project or folder belongs to the person who created it. Nobody else sees it until they are invited.
Colleagues and outside guests work together on it once invited. Four admins see and manage everything.

## Decisions (owner)
| Topic | Decision |
|---|---|
| New project | Private to the creator; every project starts private |
| Owner | Creator; ownership can be transferred; several Managers allowed |
| Who invites / removes | Owner and Managers only |
| Colleague (@everyone.film) invite | Access at once (no link), shown in their account + email; roles Viewer / Editor / Manager; never expires |
| Guest invite | As today (copy link, 14-day link, email must match); can be Editor; access always ends, default 30 days; warning 3 days before |
| Guest audit | Admin page: every guest, projects, inviter, end date, last active, what they opened |
| Group folders | Private. Grouping folder A (A, B) with folder B (C, D) gives the group A, B, C, D, and everyone sees both projects. Only someone who owns or manages both can group. Owners of both become Managers of the group. Ungroup = back to each folder's own people. A project moved into a shared group is seen by that group's people. Guests see only folders they are in. Only owner / Managers rename, recolour, archive |
| Colour, pin, order | Personal per person |
| Archive | Owner archives for everyone; others "Hide for me" |
| Projects page | Dropdown beside search: My projects / Shared with me / All / Hidden. Sort button beside search: Last edited (default), Created, Name A–Z, Client |
| People list | Only people actually on the project |
| Admins | mohamed.abdelrahman@, maryam@, ammar@, jihad@ (everyone.film): see and manage everything, not shown in People lists, firm-wide People page, move a leaver's projects to a new owner in one step |
| New staff | See nothing until invited; can create projects |
| Cast library | Stays firm-wide |
| Claude | Sees and does only what the acting person can |
| Notifications | Bell + email: invited, removed, ownership moved, guest access ends in 3 days |
| Existing projects | All deleted; nothing else uses them |
| Email sender | mohamed.abdelrahman@everyone.film for now; a dedicated address later |

## Assumptions (change if wrong)
1. **Clients stay** (only projects and everything under them are deleted). Client names stay firm-wide.
2. A colleague who has **not signed up yet** gets a pending invite that turns into access at their first Google sign-in; the email tells them to sign in.
3. **All** in the dropdown = My projects + Shared with me for normal people, and every project for admins.
4. Sending from the Google account needs an **app password** (or Workspace SMTP relay) that the owner creates and stores in the Vercel settings. It is never written into the code or the tracking files.

## Phase 0 — Clean start (needs the owner's yes on the day)
- Full backup of the database and of project files in storage; the restore is tested on a replica first.
- Delete every project and what hangs off it: workspaces, roles, slots, casting choices, presentations and versions, guest links and sessions, invitations, memberships, folders and groups, project files in storage, jobs of those projects.
- Keep: the cast library (people, media, frames), clients, accounts, settings.
- Counts are checked before and after; the deletion script is replayable and logged.

## Phase 1 — Database (one migration set after the live head at the time)
1. **Turn off firm-wide auto-join.** Stop adding @everyone.film people to projects (switch off and the join triggers removed). Domain sign-up still gives capabilities (they can create projects and use the library).
2. **Admins.** New `eps.org_admins` (the four addresses, confirmed email only). Admin = can read and manage every project, folder and access; admins are hidden from People lists.
3. **Owner.** One owner per project and per group folder; `transfer_ownership` (owner or admin); the old owner stays a Manager.
4. **Who manages.** `member_can_manage` = owner, Manager or admin only. The "any colleague with edit rights" route is removed.
5. **Colleague invite.** Confirmed domain account → membership at once (source `invitation`, no expiry). Not signed up yet → pending invite matched at first sign-in.
6. **Guest rules.** End date required, default 30 days; Editor allowed; existing link and email-match rules kept.
7. **Group folders.** Group membership = union of the people of its folders, materialised as folder memberships (the m69g mechanism). Group/ungroup checks "own or manage both". Ungroup removes the folder memberships it created. Group lists only show folders the caller is in (or every folder for admins).
8. **Personal layout.** New per-person table: colour, pin, order, hidden. Archive stays on the project, owner or admin only.
9. **Notifications.** Bell rows plus an email outbox (invited, removed, ownership moved, guest ends in 3 days), with a daily check for expiring guests.
10. **Audit.** Every access change is audit-logged; a guest-activity view (opened projects and presentations, last active) for admins.
11. Every new function revokes PUBLIC (worker role count checked, m50 lesson). New response fields are gated by a new `X-EPS-Contract`.

## Phase 2 — API and Claude tools (parity)
- Changed: invite (colleague = direct add, guest = link + required end), members list (no firm-wide rows, owner shown), group/ungroup, archive.
- New: transfer ownership, hide/unhide for me, personal colour/pin/order, list projects with view (mine / shared / all / hidden) and sort, admin: firm people list, remove from everything, move a leaver's projects, guest audit.
- Every new operation is also a Claude tool; Claude acts only as the signed-in person.
- Email sender in the web server through the outbox (retries, no duplicate sends).

## Phase 3 — Screens
- **Projects page:** view dropdown and Sort icon button beside the search; "Hide for me" and owner-only "Archive for everyone" in the right-click menu; group / ungroup follows the new rule with a clear message when not allowed; the note "shared with the team" replaced.
- **Invite modal:** colleague → "Added" at once; guest → link + end date (30 days default); role picker includes Editor for guests.
- **People list:** only real members, Owner badge, Transfer ownership, role and end-date changes for owner/Managers only.
- **Settings → People (admins only):** everyone in the firm, their projects, remove from everything, move projects to another owner; Guests tab with the audit view.
- **Bell + emails:** the four notices.

## Phase 4 — Tests
- SQL on a replica: private by default, colleague direct add, guest end dates, manager-only changes, group union / ungroup revert, own-or-manage-both, admin sees all, guest sees no other folder, personal layout isolation, archive vs hide, races (two managers at once, stale versions, duplicate invites), PUBLIC grants.
- Server and Claude-tool tests for every operation; e2e for the Projects page, invite modal, People list, Settings → People.
- Real check with two test accounts (one colleague, one guest) on the preview site before production.

## Phase 5 — Release (each step on the owner's yes)
1. Backup → Phase 0 deletion → counts checked.
2. Migrations → web previews (slides + staging) → real two-account check → production.
3. Email secret added to Vercel; first emails checked.
4. Records updated: PROGRESS, handoff, decisions.

## Risks
- The deletion cannot be undone except from the backup — the restore is proven first.
- Running web builds older than this release must not break: new fields are contract-gated, and the web goes out before or with the migrations as the release order requires.
- A personal Gmail sender has daily limits and lands in spam more easily; a dedicated address with proper DNS (SPF/DKIM) should follow.
