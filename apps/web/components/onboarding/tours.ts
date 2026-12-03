import type { TourId } from './useOnboarding';

/* Workspace tutorials. Each step points at a stable landmark by selector; a step whose landmark is not on the page
   (another mode, a narrow screen, nothing generated yet) shows as a centred card instead, so a tutorial never
   blocks on layout. Copy: what it is and what you do with it, under 35 words. */

export type TourStep = { target?: string; title: string; body: string };
export type Tour = { id: TourId; title: string; summary: string; where: 'workspace' | 'library'; steps: TourStep[] };

export const TOURS: Record<TourId, Tour> = {
  workspace: { id: 'workspace', title: 'The casting workspace', summary: 'Where a presentation is built, one slide per slot.', where: 'workspace', steps: [
    { title: 'This is your presentation', body: 'A casting workspace is the presentation itself. You work right on the slides; there are no separate forms to fill in.' },
    { target: '.workspace-tools', title: 'People, brief and project', body: 'Upload audition videos or add people from the Cast Library, read the brief and its roles, and set the client and agency logos.' },
    { target: '.lane-tabs', title: 'Shortlist · Selection · Final', body: 'One cast, three presentations. Shortlist holds everyone placed; Selection is who you picked; Final is the picked Main and Backup.' },
    { target: '.se-canvas', title: 'Edit on the slide', body: 'Click a person to change their picture or position. + adds people to the slot. Drag a card to move it.' },
    { target: '.se-rail', title: 'Every slide, in print order', body: 'The cover, then one slide per slot. Open slots show as Pending; that is fine. + Role adds a role from the brief.' },
    { target: '.lane-actions .button-primary', title: 'Generate a version', body: 'Generate checks the layout and saves a version that never changes. Download it as PDF or PowerPoint from the arrow beside it.' },
    { target: '.lane-actions [aria-label^="Share the"]', title: 'Share for review', body: 'Create a guest link for the client. It shows the newest ready version and expires after 30 days unless you change it.' },
  ] },
  cast: { id: 'cast', title: 'Adding people', summary: 'Upload, pick from the library, place on a slot.', where: 'workspace', steps: [
    { target: '.workspace-tools', title: 'People & uploads', body: 'Upload audition videos: the Studio reads the supplied facts and pulls frames. Or choose people already in the Cast Library.' },
    { target: '.se-canvas', title: 'Place them on a slot', body: 'Use + on a slot to add someone, then mark them Main, Backup or Option. Each slot has at most one Main.' },
    { target: '.se-side', title: 'People in this project', body: 'Everyone added to the project waits here. Drag a person onto the slide to place them.' },
  ] },
  presentation: { id: 'presentation', title: 'Generating and downloading', summary: 'Versions, PDF and PowerPoint.', where: 'workspace', steps: [
    { target: '.lane-tabs', title: 'Pick the presentation', body: 'Generate each presentation on its own: Shortlist, Selection or Final. The numbers show how many people each one holds.' },
    { target: '.lane-actions .button-primary', title: 'Generate', body: 'Checks run first: missing facts show as Not provided, never invented. Each Generate saves a new version; earlier ones stay as they were.' },
    { target: '.lane-actions .stage-chip', title: 'Version status', body: 'Shows the newest ready version. Download it as PDF with every frame, or as an editable PowerPoint.' },
  ] },
  share: { id: 'share', title: 'Sharing for review', summary: 'Guest links, feedback and expiry.', where: 'workspace', steps: [
    { target: '.lane-actions [aria-label^="Share the"]', title: 'Create a guest link', body: 'Guests see the newest ready version of this presentation, can mark preferences and comment. Links expire after 30 days by default.' },
    { target: '.lane-actions [aria-pressed]', title: 'See their feedback', body: 'Show guest feedback on the cards. Comments stay on the version the guest saw, so later versions start clean.' },
  ] },
  library: { id: 'library', title: 'The Cast Library', summary: 'Everyone, across every project.', where: 'library', steps: [
    { title: 'One library for every project', body: 'Each person is stored once with their facts, videos and frames, and reused across projects. Facts here are shared with every project.' },
    { target: '#cast-search', title: 'Search', body: 'Search by name, casting ID or anything they said in their video.' },
    { target: '.panel-toggle', title: 'Filters', body: 'Narrow by age, gender, languages, skills and more. A person without a value stays out of a filter that needs it.' },
    { target: '.cast-results', title: 'Open a profile', body: 'Open someone to review their facts, frames and videos. Reviewed means the facts were confirmed; it is not a casting decision.' },
  ] },
};
