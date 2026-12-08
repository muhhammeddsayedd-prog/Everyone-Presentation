/* One place for the short explanations behind every ⓘ in the Studio. Voice: say what it is, under 30 words,
   no exclamation marks, no emoji (Design Elements/docs/DESIGN_STYLE.md). */

export const GLOSSARY = {
  'needs-you': { title: 'Needs you now', body: 'Things waiting on you across your projects, most urgent first: failed processing, unclear roles, people not reviewed, guest links about to expire.' },
  pulse: { title: 'Pulse', body: 'Counts across the workspaces you opened most recently. A dash means the count could not be read, not zero.' },
  continue: { title: 'Continue', body: 'Your most recently changed casting workspaces. The bar shows how many people are in each presentation: Selection, Shortlist and Final.' },
  lanes: { title: 'Selection · Shortlist · Final', body: 'Selection holds everyone placed on a role. Shortlist is the people you starred from it. Final is the people you pushed on from the Shortlist; there each person is Main or Backup, and a slide can have several Mains.' },
  'guest-links': { title: 'Guest review links', body: 'Links that let people outside Everyone view the newest ready version. They expire after 30 days unless you change it; feedback stays on the version they saw.' },
  processing: { title: 'Processing', body: 'Work running in the background: reading specs, scanning videos, extracting frames and rendering PDFs. You can leave the page while it runs.' },
  checklist: { title: 'Getting started', body: 'The steps from a project to a shared presentation. Steps tick themselves once the Studio sees the work done.' },
  reviewed: { title: 'Reviewed', body: 'Someone confirmed the person’s facts are correct. It is not a casting decision.' },
  'main-backup': { title: 'Main and Backup', body: 'Each person pushed to Final is Main or Backup, and a slide can have several Mains. In the Selection and the Shortlist nobody is Main or Backup yet.' },
  versions: { title: 'Saved versions', body: 'Each download keeps a version that never changes. Downloading again without changes reuses it; guests see the presentation live.' },
  'open-slots': { title: 'Open slots', body: 'Places on a role that nobody fills yet. Open slots are allowed; the presentation shows them as Pending.' },
  'unreviewed': { title: 'Not reviewed', body: 'People in a project whose facts nobody has confirmed yet.' },
  'ready-versions': { title: 'Ready presentations', body: 'Presentations with at least one saved, ready version you can download or share.' },
  'active-links': { title: 'Active guest links', body: 'Guest review links that are neither revoked nor expired.' },
  'jobs-running': { title: 'Processing now', body: 'Background jobs queued or running right now.' },
  projects: { title: 'Projects', body: 'Central Everyone projects you can open. Each project has one casting workspace for its presentations.' },
} as const satisfies Record<string, { title: string; body: string }>;

export type GlossaryKey = keyof typeof GLOSSARY;
