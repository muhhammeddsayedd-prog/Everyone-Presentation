/* Screen recordings of real flows in the Studio (owner 2026-12-17), served from public/guides/flows/<id>.mp4 with a
   poster <id>.jpg. Recorded with the flow recorder (1080p60), re-encoded for the web at 1600px/30fps, no sound.
   Chapters are the recorder's own step captions (chapters.txt), so the step lists match what the video shows.
   Audience 'all' = also shown to guests (people outside the company); recordings showing staff
   profiles or internal home data stay staff-only. C2's Claude sidebar (chat titles, account) is blurred. */

export type FlowVideoGroup = 'start' | 'brief' | 'cast' | 'slides' | 'share' | 'account' | 'claude';
export type FlowChapter = { at: number; label: string };
export type FlowVideo = { id: string; title: string; summary: string; group: FlowVideoGroup; audience: 'all' | 'staff'; /** seconds */ length: number; chapters: FlowChapter[] };

export const FLOW_VIDEO_GROUPS: { key: FlowVideoGroup; label: string }[] = [
  { key: 'start', label: 'Getting started' }, { key: 'brief', label: 'Brief and roles' }, { key: 'cast', label: 'Cast' },
  { key: 'slides', label: 'Slides and lanes' }, { key: 'share', label: 'Share and review' }, { key: 'account', label: 'Your account' },
  { key: 'claude', label: 'Claude' },
];

export const FLOW_VIDEOS: FlowVideo[] = [
  { id: '01-first-sign-in-and-onboarding', title: "Your first sign-in", summary: "The welcome guide: your profile, Claude, and the short tour.", group: 'start', audience: 'staff', length: 46, chapters: [
    { at: 0, label: "Home, after signing in with Google" },
    { at: 2, label: "The Welcome guide: first, who you are" },
    { at: 14, label: "Connect Claude, or do it later" },
    { at: 19, label: "The tour: how the work flows" },
    { at: 30, label: "Start working" },
    { at: 35, label: "Every tour can be started again from Help" },
  ] },
  { id: '02-create-a-project', title: "Create a project", summary: "A new project, its overview, and how to start building it.", group: 'start', audience: 'staff', length: 30, chapters: [
    { at: 0, label: "Projects" },
    { at: 1, label: "Click New project" },
    { at: 4, label: "Fill in the project details" },
    { at: 11, label: "Create the project" },
    { at: 14, label: "The new project opens on its overview" },
    { at: 19, label: "Pick a lane to start with" },
    { at: 23, label: "Choose how to build it" },
  ] },
  { id: '21-organise-projects', title: "Organise your projects", summary: "Search, filter, folders and groups on the Projects page.", group: 'start', audience: 'staff', length: 55, chapters: [
    { at: 0, label: "Search projects, clients and presentations" },
    { at: 6, label: "Filter by status, folder or group" },
    { at: 15, label: "Grid or list" },
    { at: 22, label: "Click a project to see its details" },
    { at: 31, label: "Right-click for actions" },
    { at: 38, label: "Most actions can be undone" },
    { at: 43, label: "Mark a project as a test" },
  ] },
  { id: '04-manual-brief-and-roles', title: "Write the brief and roles", summary: "General requirements, roles and headcount, by hand.", group: 'brief', audience: 'staff', length: 67, chapters: [
    { at: 0, label: "Brief & sources" },
    { at: 1, label: "Write the general requirements" },
    { at: 15, label: "Add a role" },
    { at: 26, label: "Say who fits the role" },
    { at: 34, label: "Add the other roles" },
    { at: 56, label: "Change the headcount" },
    { at: 60, label: "Close the panel: each role now has slides" },
  ] },
  { id: '08-add-person-manually', title: "Add a person by hand", summary: "Basics only; anything left empty stays Not provided.", group: 'cast', audience: 'staff', length: 31, chapters: [
    { at: 0, label: "Project settings, People & uploads" },
    { at: 5, label: "Add manually" },
    { at: 8, label: "Basics: name, casting ID, gender, age, city" },
    { at: 20, label: "Anything left empty stays \"Not provided\"" },
    { at: 23, label: "Save and add to the project" },
    { at: 28, label: "They are now in the project and the Library" },
  ] },
  { id: '09-find-people-in-library', title: "Find people in the Cast Library", summary: "Search, filter, open a profile and add to a role.", group: 'cast', audience: 'staff', length: 51, chapters: [
    { at: 0, label: "Open the Cast Library" },
    { at: 1, label: "Search, even with a typo" },
    { at: 12, label: "Filter the results" },
    { at: 22, label: "Change the view" },
    { at: 30, label: "Open a profile" },
    { at: 36, label: "Add her to a role" },
  ] },
  { id: '10-cast-a-slot', title: "Cast a slot", summary: "Add people to a role’s slide and arrange them.", group: 'cast', audience: 'staff', length: 71, chapters: [
    { at: 0, label: "Go to the role’s slide" },
    { at: 3, label: "Click + Add person and pick from the Cast Library" },
    { at: 19, label: "The card appears. Changes save straight away" },
    { at: 21, label: "Add another person to the same slot" },
    { at: 36, label: "Cast the Grandfather too" },
    { at: 53, label: "Click a card to open its tools" },
    { at: 65, label: "Reorder with Alt + arrow keys" },
  ] },
  { id: '15-project-availability', title: "Availability for this project", summary: "Available, Checking and the dots on the cards.", group: 'cast', audience: 'staff', length: 33, chapters: [
    { at: 0, label: "Open Availability from a card" },
    { at: 2, label: "Available, with dates" },
    { at: 14, label: "Checking, with a note for the team" },
    { at: 27, label: "Coloured dots show on the cards" },
  ] },
  { id: '14-review-facts', title: "Review the facts", summary: "Check what will print and mark it reviewed.", group: 'cast', audience: 'staff', length: 26, chapters: [
    { at: 0, label: "The alert badge: facts not reviewed" },
    { at: 5, label: "Review facts shows what will print" },
    { at: 12, label: "Mark reviewed confirms the facts are correct" },
    { at: 15, label: "Wrong fact? Open the profile to edit it" },
  ] },
  { id: '11-lanes-selection-shortlist-final', title: "Selection, Shortlist and Final", summary: "Star people forward; choose Main or Backup in Final.", group: 'slides', audience: 'all', length: 44, chapters: [
    { at: 0, label: "Selection: everyone cast on the project" },
    { at: 5, label: "Star a person to add them to the Shortlist" },
    { at: 15, label: "Switch to the Shortlist" },
    { at: 21, label: "Star again to push them to Final" },
    { at: 27, label: "In Final, choose Main or Backup" },
    { at: 38, label: "Each lane is its own presentation" },
  ] },
  { id: '12-frame-and-picture', title: "Frame a picture", summary: "Zoom, move or replace the picture on a card.", group: 'slides', audience: 'all', length: 37, chapters: [
    { at: 0, label: "Double-click a card to frame its picture" },
    { at: 6, label: "Zoom in" },
    { at: 10, label: "Drag to move the picture" },
    { at: 16, label: "Changes save on their own. Press Done" },
    { at: 20, label: "Replace the picture" },
  ] },
  { id: '13-organise-slides', title: "Organise the slides", summary: "Hide, move, add, delete and group slides.", group: 'slides', audience: 'all', length: 64, chapters: [
    { at: 0, label: "Right-click a slide for its actions" },
    { at: 3, label: "Hide a slide: it stays here but leaves the PDF" },
    { at: 10, label: "Move a role up or down" },
    { at: 22, label: "Add a slide and carry people over" },
    { at: 34, label: "Delete a slide. The people stay in the project" },
    { at: 48, label: "Choose two slides and group them into a copy" },
    { at: 56, label: "Every change can be undone" },
  ] },
  { id: '23-remove-and-undo', title: "Remove and undo", summary: "Take people out of a lane or the project, and put them back.", group: 'slides', audience: 'staff', length: 63, chapters: [
    { at: 0, label: "In Final, Remove sends a person back to the Shortlist" },
    { at: 9, label: "Every removal shows Undo" },
    { at: 14, label: "In the Selection, you confirm first" },
    { at: 30, label: "They stay in the project and the Library. Undo" },
    { at: 34, label: "Remove someone from the whole project" },
    { at: 46, label: "Review every casting choice it takes away" },
    { at: 53, label: "Undo removal puts every choice back" },
  ] },
  { id: '17-share-and-client-review', title: "Share for client review", summary: "Create a review link and see the client’s feedback.", group: 'share', audience: 'all', length: 73, chapters: [
    { at: 0, label: "Share, then Review link" },
    { at: 7, label: "Name the link, choose access and feedback" },
    { at: 14, label: "Create the link. The URL is shown once" },
    { at: 22, label: "The client opens the link" },
    { at: 29, label: "They like a person" },
    { at: 32, label: "Once: their name and company" },
    { at: 40, label: "Comment, or ask about availability" },
    { at: 52, label: "The team sees the feedback on the card" },
  ] },
  { id: '18-review-link-lifecycle', title: "Manage review links", summary: "Edit access, hold a moment, rotate or revoke a link.", group: 'share', audience: 'staff', length: 45, chapters: [
    { at: 0, label: "Every link and its state, in one list" },
    { at: 8, label: "Edit access: change when it ends" },
    { at: 16, label: "Hold this moment: guests see a frozen copy" },
    { at: 22, label: "Release goes back to live" },
    { at: 25, label: "Rotate URL: the old one stops working" },
    { at: 32, label: "Revoke: every guest session ends at once" },
  ] },
  { id: '20-invite-and-accept', title: "Invite people to a project", summary: "Choose access, role and end date; manage it later.", group: 'share', audience: 'staff', length: 36, chapters: [
    { at: 0, label: "Share, then Invite to the project" },
    { at: 6, label: "Choose where they get access" },
    { at: 8, label: "Emails, role and when access ends" },
    { at: 15, label: "Invite. Links are copied, not emailed" },
    { at: 22, label: "Manage access: roles, end dates, withdraw" },
  ] },
  { id: '25-settings-and-profile', title: "Profile and settings", summary: "Your profile, light or dark, and Studio settings.", group: 'account', audience: 'staff', length: 40, chapters: [
    { at: 0, label: "Your avatar opens Profile and Settings" },
    { at: 6, label: "About you, contact and bio" },
    { at: 12, label: "A save bar appears. Discard this time" },
    { at: 18, label: "Light or dark, from the top bar" },
    { at: 25, label: "Settings: audience presets and studio defaults" },
    { at: 34, label: "Connections are read-only" },
  ] },
  { id: 'C2-claude-connector', title: "Connect Claude", summary: "Add the Studio as a custom connector in Claude.", group: 'claude', audience: 'staff', length: 76, chapters: [
    { at: 0, label: "Claude settings: Connectors" },
    { at: 6, label: "Everyone Presentation Studio: connected" },
    { at: 15, label: "Its tools, and when Claude may use them" },
    { at: 33, label: "Adding it: Add, then Add custom connector" },
    { at: 54, label: "Already added, so cancel this time" },
    { at: 56, label: "In a chat, turn on Everyone Presentation Studio" },
  ] },
  { id: 'C1-studio-claude', title: "Claude in the Studio", summary: "Where Claude lives in the Studio: status, guide and prompts.", group: 'claude', audience: 'staff', length: 81, chapters: [
    { at: 0, label: "Your account menu shows Claude is connected" },
    { at: 5, label: "Connect Claude to the Studio" },
    { at: 12, label: "The guide: connect from any Claude app" },
    { at: 18, label: "2 · Add a custom connector: name, URL and Client ID" },
    { at: 25, label: "3 · Connect and approve, 4 · turn it on in a chat" },
    { at: 33, label: "The same from the Help menu" },
    { at: 40, label: "The Welcome guide has a Claude step" },
    { at: 52, label: "Your Profile has a Claude card" },
    { at: 62, label: "Claude prompts: ready-made requests" },
    { at: 69, label: "And when you start a project: Build it with Claude" },
  ] },
  { id: '05-build-with-claude', title: "Build with Claude", summary: "The Claude prompts library and starting a project with Claude.", group: 'claude', audience: 'staff', length: 41, chapters: [
    { at: 0, label: "Help, then Connect Claude" },
    { at: 8, label: "The Claude prompts library" },
    { at: 13, label: "Filter by category" },
    { at: 20, label: "Or search" },
    { at: 26, label: "Copy a prompt to paste into Claude" },
    { at: 32, label: "Or start a project with Claude" },
  ] },
];

const byId = new Map(FLOW_VIDEOS.map(video => [video.id, video]));
export function flowVideo(id: string): FlowVideo {
  const video = byId.get(id);
  if (!video) throw new Error(`Unknown flow video ${id}`);
  return video;
}
export const flowVideoSrc = (id: string) => `/guides/flows/${id}.mp4`;
export const flowVideoPoster = (id: string) => `/guides/flows/${id}.jpg`;
/** Guests (people outside the company) see only the videos that apply to them. */
export const flowVideosFor = (guest: boolean) => FLOW_VIDEOS.filter(video => !guest || video.audience === 'all');
