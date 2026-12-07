/* Claude Prompts (owner 2026-12-06): ready prompts for Claude in the Kylon channel, which works through the Studio's
 * MCP tools with the asking user's own permissions. Each prompt names what to do in plain words; Claude picks the tools.
 * Placeholders in {braces} are filled from the project the panel was opened on. The rest ({role}, [brackets]) are blanks:
 * copying a prompt asks for them first (owner 2026-12-06), and a blank left empty stays in [brackets] for Claude to ask about.
 * Prompts never ask Claude to invent facts or images: missing details stay "Not provided" and open slots stay Pending. */

export const PROMPT_CATEGORIES = [
  { key: 'start', label: 'Start a presentation' },
  { key: 'roles', label: 'Roles & breakdown' },
  { key: 'cast', label: 'Find & add cast' },
  { key: 'slides', label: 'Slides & frames' },
  { key: 'generate', label: 'Download & versions' },
  { key: 'share', label: 'Share & feedback' },
  { key: 'checks', label: 'Checks & review' },
] as const;
export type PromptCategory = typeof PROMPT_CATEGORIES[number]['key'];

export interface ClaudePrompt { id: string; category: PromptCategory; title: string; when: string; prompt: string; tags: string[] }

export const CLAUDE_PROMPTS: readonly ClaudePrompt[] = [
  // Start a presentation
  { id: 'start-full', category: 'start', title: 'Build the whole cast presentation', tags: ['automated', 'new'],
    when: 'A new project, and you want Claude to do the set-up end to end.',
    prompt: 'In Everyone Presentation Studio, open the project "{project}" ({projectId}). Start its Cast Presentation on the Cast Shortlist lane. I will paste the cast breakdown next: read it into roles, headcounts and requirements, show me the roles to confirm, then suggest cast for each role from the library. Do not invent any fact or image; leave missing details as Not provided and open slots as Pending.' },
  { id: 'start-breakdown', category: 'start', title: 'Start from a breakdown I paste', tags: ['breakdown', 'new'],
    when: 'You have the breakdown as text and want the roles set up.',
    prompt: 'For the project "{project}" ({projectId}) in Everyone Presentation Studio, create the casting workspace if it does not exist yet, then submit this cast breakdown as the source brief and wait for it to be read. When it is done, list every role with its headcount and requirements so I can confirm them.\n\n[paste the breakdown here]' },
  { id: 'start-shortlist', category: 'start', title: 'Start on the Selection lane', tags: ['lanes', 'new'],
    when: 'The client wants a wide shortlist first.',
    prompt: 'Open the project "{project}" ({projectId}) in Everyone Presentation Studio and start its Cast Presentation on the Cast Selection lane. Then tell me which roles exist and how many people each one needs.' },
  { id: 'start-status', category: 'start', title: 'Where is this project at?', tags: ['status'],
    when: 'Picking up a project someone else started.',
    prompt: 'Give me a short status of the project "{project}" ({projectId}) in Everyone Presentation Studio: the roles, how many slots are filled on each lane (Selection, Shortlist, Final), who is Main and Backup, which facts are not reviewed yet, and the newest ready presentation versions.' },

  // Roles & breakdown
  { id: 'roles-list', category: 'roles', title: 'List roles and requirements', tags: ['roles'],
    when: 'Checking what the breakdown asked for.',
    prompt: 'List every role in the project "{project}" ({projectId}) with its headcount, category and requirements (age, gender, look, skills, languages, notes). Mark anything that is Not provided.' },
  { id: 'roles-add', category: 'roles', title: 'Add a role', tags: ['roles', 'manual'],
    when: 'The breakdown missed a role.',
    prompt: 'In the project "{project}" ({projectId}), add a role called "{role}" with a headcount of [number] and these requirements: [requirements]. Leave anything I did not give as Not provided.' },
  { id: 'roles-headcount', category: 'roles', title: 'Change how many people a role needs', tags: ['roles', 'slots'],
    when: 'The client changed a headcount.',
    prompt: 'In the project "{project}" ({projectId}), change the role "{role}" to need [number] people. Tell me if any assigned cast would lose its slot before you change it.' },
  { id: 'roles-update', category: 'roles', title: 'Update a role\'s requirements', tags: ['roles'],
    when: 'New notes from the director.',
    prompt: 'Update the requirements of the role "{role}" in the project "{project}" ({projectId}) with these notes: [notes]. Keep the existing requirements that the notes do not change, and show me the result.' },
  { id: 'roles-clarify', category: 'roles', title: 'What is still unclear?', tags: ['roles', 'checks'],
    when: 'Before sending questions to the client.',
    prompt: 'Read the roles and general requirements of the project "{project}" ({projectId}) and list what is missing or unclear for each role, as short questions I can send to the client.' },

  // Find & add cast
  { id: 'cast-suggest', category: 'cast', title: 'Suggest cast for a role', tags: ['search', 'library'],
    when: 'Filling a role from the cast library.',
    prompt: 'Search the cast library for people who fit the role "{role}" in the project "{project}" ({projectId}). Use the role\'s requirements as filters, show me the 10 best matches with why each fits, and do not add anyone until I choose.' },
  { id: 'cast-add', category: 'cast', title: 'Add people to a role', tags: ['assign'],
    when: 'You already know who you want.',
    prompt: 'In the project "{project}" ({projectId}), add these people to the role "{role}" on the Cast Shortlist lane: [names]. Then push [Main name] to Final as Main (a slide can have several Mains). Tell me if any of them is already on another role.' },
  { id: 'cast-fill-all', category: 'cast', title: 'Fill every open slot', tags: ['search', 'assign', 'automated'],
    when: 'A first pass across all roles.',
    prompt: 'For every role in the project "{project}" ({projectId}) that still has open slots, suggest up to 3 people from the cast library each. Show me the list grouped by role first; add them as Options only after I confirm.' },
  { id: 'cast-main', category: 'cast', title: 'Set the Main for each slot', tags: ['main', 'backup'],
    when: 'Turning options into a decision.',
    prompt: 'In the project "{project}" ({projectId}), show me each slot with its people. For "{role}", make [Main name] the Main and [Backup name] the Backup.' },
  { id: 'cast-duplicates', category: 'cast', title: 'Check for duplicate people', tags: ['library', 'checks'],
    when: 'After adding many people at once.',
    prompt: 'Check the people in the project "{project}" ({projectId}) for possible duplicates in the cast library and list them with the reason. Do not merge anything without asking me.' },

  // Slides & frames
  { id: 'slides-frames', category: 'slides', title: 'Pick frames from videos', tags: ['frames', 'video'],
    when: 'People have videos but no good picture.',
    prompt: 'For the people on the "{role}" role in the project "{project}" ({projectId}), pull frames from their videos and choose the clearest portrait frame for each slide. Tell me who has no usable frame instead of using another picture.' },
  { id: 'slides-order', category: 'slides', title: 'Reorder the presentation', tags: ['order'],
    when: 'The roles should follow the script order.',
    prompt: 'In the project "{project}" ({projectId}), put the roles in this order: [role order]. Then list the slides in the new order.' },
  { id: 'slides-wording', category: 'slides', title: 'Tidy the slide wording', tags: ['wording'],
    when: 'Before the client sees it.',
    prompt: 'Read the slides of the Cast Shortlist lane in the project "{project}" ({projectId}) and suggest shorter, consistent wording for the role names and notes. Show me the changes before saving any.' },
  { id: 'slides-missing', category: 'slides', title: 'Which slides are incomplete?', tags: ['checks'],
    when: 'A quick gap check.',
    prompt: 'List every slide in the project "{project}" ({projectId}) that is missing a picture, an age, a height or a video link, grouped by role. Do not fill anything in.' },

  // Download & versions (a download saves a version; Generate is no longer a separate step)
  { id: 'gen-selection', category: 'generate', title: 'Download the Cast Shortlist', tags: ['download', 'pdf'],
    when: 'The selection is ready to send.',
    prompt: 'Export the Cast Shortlist of the project "{project}" ({projectId}) as a PDF and give me the download link. Then check the export and tell me what the client will see, who has no picture, and what changed since the previous version.' },
  { id: 'gen-shortlist', category: 'generate', title: 'Download the Cast Selection', tags: ['download'],
    when: 'Sending the wide shortlist.',
    prompt: 'Export the Cast Selection of the project "{project}" ({projectId}) as a PDF and as PowerPoint, and give me both download links when they are ready.' },
  { id: 'gen-final', category: 'generate', title: 'Download the Final Cast', tags: ['download', 'final'],
    when: 'The client has decided.',
    prompt: 'Prepare the Final Cast of the project "{project}" ({projectId}): it holds the picked Main and Backup of each slot. First tell me about any slot that has no Main, then export it as a PDF and give me the download link.' },
  { id: 'gen-versions', category: 'generate', title: 'Compare saved versions', tags: ['versions'],
    when: 'What changed between two sends?',
    prompt: 'List the saved versions of the Cast Shortlist for the project "{project}" ({projectId}) and tell me who was added, removed or moved between the newest two.' },

  // Share & feedback
  { id: 'share-link', category: 'share', title: 'Make a review link for the client', tags: ['share', 'link'],
    when: 'Sending the presentation to the client.',
    prompt: 'Create a live client link for the Cast Shortlist of the project "{project}" ({projectId}) for {client}. Use the default 30-day expiry, label it for {client}, and give me the link.' },
  { id: 'share-feedback', category: 'share', title: 'Summarise client feedback', tags: ['feedback'],
    when: 'The client left comments.',
    prompt: 'Summarise the client feedback on the Cast Shortlist of the project "{project}" ({projectId}): who they liked, who they disliked, their availability answers and their open comments, grouped by role.' },
  { id: 'share-apply', category: 'share', title: 'Turn feedback into changes', tags: ['feedback', 'assign'],
    when: 'Acting on the client\'s choices.',
    prompt: 'Read the client feedback on the project "{project}" ({projectId}) and propose the cast changes it implies (Main, Backup, removed). Wait for my OK before changing anything.' },
  { id: 'share-revoke', category: 'share', title: 'Stop a review link', tags: ['share', 'link'],
    when: 'A link went to the wrong person.',
    prompt: 'List the active review links of the project "{project}" ({projectId}) with who they were made for, and revoke the one for [audience].' },

  // Checks & review
  { id: 'check-facts', category: 'checks', title: 'Which facts are not reviewed?', tags: ['facts', 'review'],
    when: 'Before generating.',
    prompt: 'List the people in the project "{project}" ({projectId}) whose facts are not confirmed as reviewed yet, with the facts that look incomplete. Do not mark anything as reviewed.' },
  { id: 'check-confirm', category: 'checks', title: 'Confirm facts as reviewed', tags: ['facts', 'review'],
    when: 'You checked the facts yourself.',
    prompt: 'I have checked the facts of [names] in the project "{project}" ({projectId}). Mark their facts as reviewed (factual confirmation only, not a casting decision).' },
  { id: 'check-fit', category: 'checks', title: 'Does the cast fit the brief?', tags: ['fit', 'roles'],
    when: 'A second opinion before sending.',
    prompt: 'For each role in the project "{project}" ({projectId}), check the assigned people against the role requirements and tell me where someone does not fit (age, look, languages, skills). Only use facts that are on their profile.' },
  { id: 'check-ready', category: 'checks', title: 'Ready to send?', tags: ['checks', 'generate'],
    when: 'The last check.',
    prompt: 'Is the Cast Shortlist of the project "{project}" ({projectId}) ready to send? Check for empty slots, Final slots without a Main, missing pictures and unreviewed facts, and give me a short list of what to fix.' },
];

/** Fills {project}, {projectId} and {client} from the context; other placeholders stay for the user. */
export function fillPrompt(text: string, context: { project?: string; projectId?: string; client?: string | null }): string {
  return text.replace(/\{(project|projectId|client)\}/gu, (whole, key: 'project' | 'projectId' | 'client') => {
    const value = context[key];
    if (value) return value;
    return key === 'projectId' ? '' : key === 'client' ? 'the client' : whole;
  }).replace(/ \(\)/gu, '');
}

/** The opening message for "Use Claude" in the start steps. */
export function openingPrompt(context: { project: string; projectId: string; client?: string | null }): string {
  return fillPrompt(CLAUDE_PROMPTS.find(prompt => prompt.id === 'start-full')!.prompt, context);
}

/* Blanks (owner 2026-12-06): every {name} or [words] left after `fillPrompt` is a blank the copy popup asks for. The
 * same blank twice is one field. A blank left empty is copied as [words], so Claude in the channel asks for it. */
/** What a blank is (cycle 13 smart blanks): it decides the field and where its choices and suggestions come from.
 * Every kind still accepts typed text. */
export type BlankKind = 'project' | 'role' | 'person' | 'people' | 'number' | 'link' | 'roleOrder' | 'text';
export interface PromptBlank { key: string; label: string; multiline: boolean; kind: BlankKind }
const KINDS: Record<string, BlankKind> = { project: 'project', role: 'role', 'main name': 'person', 'backup name': 'person', name: 'person', names: 'people',
  number: 'number', audience: 'link', 'role order': 'roleOrder' };
export type PromptPart = { text: string } | { blank: string; raw: string };
const BLANK = /\{([a-zA-Z]+)\}|\[([^\]\n]{1,60})\]/gu;
const LABELS: Record<string, string> = { 'paste the breakdown here': 'Breakdown', number: 'Number of people', audience: 'Who the link was made for', project: 'Project', names: 'People' };
const blankKey = (match: RegExpExecArray) => (match[1] ?? match[2]).trim().toLocaleLowerCase();

/** The prompt as text and blanks, in order. */
export function promptParts(text: string): PromptPart[] {
  const parts: PromptPart[] = []; let last = 0;
  for (const match of text.matchAll(BLANK)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ blank: blankKey(match as RegExpExecArray), raw: match[0] }); last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
/** Each blank once, in the order it first appears. */
export function promptBlanks(text: string): PromptBlank[] {
  const seen = new Map<string, PromptBlank>();
  for (const match of text.matchAll(BLANK)) {
    const key = blankKey(match as RegExpExecArray); if (seen.has(key)) continue;
    const label = LABELS[key] ?? key.charAt(0).toLocaleUpperCase() + key.slice(1);
    const kind = KINDS[key] ?? 'text';
    seen.set(key, { key, label, kind, multiline: kind === 'text' && /breakdown|requirements|notes/u.test(key) });
  }
  return [...seen.values()];
}
/** The text to copy: filled blanks take their value, empty ones stay as [words]. */
export function fillBlanks(text: string, values: Record<string, string>): string {
  return promptParts(text).map(part => 'text' in part ? part.text : values[part.blank]?.trim() || (part.raw.startsWith('{') ? `[${part.blank}]` : part.raw)).join('');
}
