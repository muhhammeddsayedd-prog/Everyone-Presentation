import type { TourId } from './useOnboarding';

/* Workspace tutorials. Each step points at a stable landmark by selector; a step whose landmark is not on the page
   (another mode, a narrow screen, nothing generated yet) shows as a centred card instead, so a tutorial never
   blocks on layout. Copy: what it is and what you do with it, under 35 words. */

export type TourStep = { target?: string; title: string; body: string };
export type Tour = { id: TourId; title: string; summary: string; where: 'workspace' | 'library'; steps: TourStep[] };

export const TOURS: Record<TourId, Tour> = {
  workspace: { id: 'workspace', title: 'The casting workspace', summary: 'Where a presentation is built, one slide per slot.', where: 'workspace', steps: [
    { title: 'This is your presentation', body: 'A casting workspace is the presentation itself. You work right on the slides; there are no separate forms to fill in.' },
    { target: '[aria-label="Project settings"]', title: 'Project settings', body: 'People & uploads, Brief & sources, and Project & logos open from here: upload videos, read the brief and its roles, and set the logos.' },
    { target: '.lane-tabs', title: 'Selection · Shortlist · Final', body: 'One cast, three presentations. Selection holds everyone placed; the star adds people to the Shortlist, and again pushes them to Final, where each is Main or Backup.' },
    { target: '.se-canvas', title: 'Edit on the slide', body: 'Click a person to change their picture or position. + adds people to the slot. Drag a card to move it.' },
    { target: '.se-rail', title: 'Every slide, in print order', body: 'The cover, then one slide per slot. Open slots show as Pending; that is fine. + Role adds a role from the brief.' },
    { target: '.se-bar-tools [aria-label^="Share the"]', title: 'Download and share', body: 'Share holds Download (PDF, PowerPoint or Keynote), the live guest link and guest feedback. A dot means the slides changed since the last download.' },
  ] },
  cast: { id: 'cast', title: 'Adding people', summary: 'Upload, pick from the library, place on a slot.', where: 'workspace', steps: [
    { target: '[aria-label="Project settings"]', title: 'People & uploads', body: 'Open Project settings, then People & uploads. Upload audition videos: the Studio reads the supplied facts and pulls frames. Or choose people already in the Cast Library.' },
    { target: '.se-canvas', title: 'Place them on a slot', body: 'Use + on a slot to add someone. In Final, mark each person Main or Backup; a slide can have several Mains.' },
    { target: '.se-side', title: 'People in this project', body: 'Everyone added to the project waits here. Drag a person onto the slide to place them.' },
  ] },
  presentation: { id: 'presentation', title: 'Downloading', summary: 'PDF, PowerPoint and Keynote, any time.', where: 'workspace', steps: [
    { target: '.lane-tabs', title: 'Pick the presentation', body: 'Download each presentation on its own: Selection, Shortlist or Final. The numbers show how many people each one holds.' },
    { target: '.se-bar-tools [aria-label^="Share the"]', title: 'Download', body: 'Download is in Share: choose PDF, PowerPoint or Keynote. The slides are checked first; missing facts show as Not provided, never invented. Text that does not fit is named so you can shorten it.' },
    { target: '.se-bar-tools [aria-label^="Share the"]', title: 'Every download is kept', body: 'Each download keeps a copy that never changes. Downloading again without changes gives the same file.' },
  ] },
  share: { id: 'share', title: 'Sharing for review', summary: 'Guest links, feedback and expiry.', where: 'workspace', steps: [
    { target: '.se-bar-tools [aria-label^="Share the"]', title: 'Create a guest link', body: 'Review link in Share. Guests see this presentation live, as you build it: they can like, dislike, comment on and ask about each person. Links expire after 30 days unless you choose otherwise.' },
    { target: '.se-bar-tools [aria-label^="Share the"]', title: 'See their feedback', body: 'Turn on Guest feedback in Share to see it on the cards. Click a person to reply, answer availability or resolve a comment.' },
  ] },
  library: { id: 'library', title: 'The Cast Library', summary: 'Everyone, across every project.', where: 'library', steps: [
    { title: 'One library for every project', body: 'Each person is stored once with their facts, videos and frames, and reused across projects. Facts here are shared with every project.' },
    { target: '#cast-search', title: 'Search', body: 'Search by name, casting ID or anything they said in their video.' },
    { target: '.panel-toggle', title: 'Filters', body: 'Narrow by age, gender, languages, skills and more. A person without a value stays out of a filter that needs it.' },
    { target: '.cast-results', title: 'Open a profile', body: 'Open someone to review their facts, frames and videos. Reviewed means the facts were confirmed; it is not a casting decision.' },
  ] },
};
