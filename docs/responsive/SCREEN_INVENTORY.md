# Screen inventory

Every screen, modal, popup, side panel, tutorial and empty state in the web app, for the responsive audit (package H).
**Suite** names the screen id in `tests/responsive/screens.ts` that captures it at every width. "—" means it is not
captured yet: it needs state the synthetic mocks do not build (add it when its package touches it).
**Owner** is the work package or feature area that owns it (see the Work packages tab of the plan).
Paths: `C/` = `apps/web/components/`, `app/` = `apps/web/app/`.

Most of the Studio is one client-routed app: `app/(studio)/[...path]` renders `C/StudioApp.tsx`, which picks the screen
from the URL. Workspace URLs (`/projects/:p/casting/:w/:lane`) switch the frame to the workspace layout.

## 1. Pages

| Screen | URL | Component | Access | Suite | Owner |
|---|---|---|---|---|---|
| Sign-in stage | any Studio URL, signed out (central mode) | `C/BusinessSignIn.tsx`, `C/SignInStage.tsx` | public | `sign-in` | H |
| Local session gate | any Studio URL, signed out (fixture mode) | `SessionGate` in StudioApp | dev only | — | H |
| Home | `/home` | `C/home/HomeView.tsx` | signed in | `home` | H |
| Projects (folders) | `/projects` | `C/ProjectList.tsx` + `C/projects/*` | signed in | `projects` | projects |
| Project overview | `/projects/:p` | `C/ProjectOverview.tsx` | project | `project-overview` | projects |
| Presentation start steps | `/projects/:p/start` | `C/start/PresentationStart.tsx` | project | `presentation-start` | projects |
| Slide editor | `/projects/:p/casting/:w/{selection,shortlist,final}` | `WorkspaceView` → `C/slide-editor/WorkspaceEditor.tsx` → `SlideEditor` | project (central mode) | `editor-selection`, `editor-final` | E |
| Workspace step view (fixture mode) | same URL in local mode | `C/workspace/StepFlow.tsx` | dev only | — | — |
| Library hub | `/library` | `C/library/LibraryHub.tsx` | staff (not guests) | `library` | F |
| Cast Library | `/library/cast` | `C/CastLibraryView.tsx` + `CastLibraryFacets` | staff | `cast-library` | F |
| Cast profile page | `/library/cast/:candidateId` | `C/CandidateDetailView.tsx` | staff | `candidate` | F |
| Profile | `/profile` | `C/profile/ProfileView.tsx` | signed in | `profile` | H |
| Person profile | `/people/:principalId` | `C/profile/PersonProfileView.tsx` | signed in | — | G |
| Presentations index | `/presentations` | `C/PresentationIndex.tsx` | central | `presentations` | E |
| Presentation version | `/presentations/versions/:v` | `C/PresentationVersionView.tsx` | central | — | E |
| Version media | `/presentations/versions/:v/media/:asset` | `VersionMediaView` | central | — | E |
| Series sharing | `/presentations/series/:s/sharing` | `C/ReviewSharingView.tsx` → `C/share/ShareWorkspace.tsx` | central | — | G |
| Settings | `/settings` | `C/SettingsView.tsx` | staff | `settings` | H |
| Processing (jobs) | `/processing` | `C/ProcessingView.tsx` | signed in | `processing` | B |
| 404 | any other URL | StudioApp `system-state-404` | — | `not-found` | H |
| Guest unavailable | `/library*`, `/settings` as a guest | StudioApp `GuestUnavailable` | guest | — | G |
| Access ended | project URL without access | `C/members/AccessEnded.tsx` | — | — | G |
| Invite accept | `/invite/:token`, `/invite` | `C/members/InviteAccept.tsx` | invite token | — | G |
| Guest review | `/r/:token` | `C/GuestReviewView.tsx` → `GuestPresentation` | guest token | `guest-review` | G |
| Guest media | `/m/:grant/versions/:v/media/:asset`, `/m/playback` | `GrantMediaView` | grant | — | G |
| OAuth consent (Claude connector) | `/oauth/consent` | `OAuthConsent` + `SignInStage` | OAuth | — | H |
| Dev probes | `/dev/central-logo-probe`, `/dev/library-filters` | dev only | dev | — | — |

## 2. App shell

| Piece | Component | Suite | Owner |
|---|---|---|---|
| Frame (top bar, project band, page) | `C/shell/Frame.tsx` `AppFrame`, `TopBar`; CSS `styles/frame.css`, `shell.css`, `latest-mobile.css` | every screen | H |
| Navigation pill (Projects · Home · Library) | `Frame.tsx` `IconRail` | every screen | H |
| Phone navigation drawer | `C/shell/NavDrawer.tsx` (package H) | `nav-drawer` | H |
| Account menu | `C/shell/ProfileMenu.tsx` | `account-menu` | H |
| Help and guides menu | `C/onboarding/HelpMenu.tsx` | `help-menu` | H |
| Recent workspaces menu | `Frame.tsx` (history icon) | — (needs recent history) | H |
| Theme toggle | `C/theme/ThemeToggle.tsx` | every screen | H |
| Page frame + right config panel | `C/shell/PageFrame.tsx` (`config-panel`, overlay under 1280) | `projects-filters`, `cast-library`, `settings` | H |
| Toasts | `C/ui/Toast.tsx` | — | H |
| Unsaved changes prompt | `C/ui/UnsavedChanges.tsx` (alertdialog) | — | H |

## 3. Modals, drawers and popups

| Overlay | Component | Opened from | Suite | Owner |
|---|---|---|---|---|
| Confirm (shared) | `C/ui/Confirm.tsx` → `ConfirmModal` (21 callers) | delete/archive/retire actions | — | H (primitive) |
| New project drawer | `C/NewProject.tsx` | Projects › New project | `projects-new` | projects |
| Edit project / Move / Group name | `C/projects/FolderDialogs.tsx` | folder menu, action bar | — | projects |
| People in a project | `ProjectList.tsx:482` | folder members action | — | L |
| Share for review drawer | `C/ShareDrawer.tsx` | Projects / version page | — | G |
| Folder colour popover | `C/projects/FolderActions.tsx` | folder action bar | — | projects |
| Folder team popover | `C/projects/FolderTeam.tsx` | avatars on a folder card | — | projects |
| Rename series | `PresentationIndex.tsx:102` | series menu | — | E |
| Processing details drawer | `ProcessingView.tsx` `JobDrawer` | `/processing?job=` | — (needs job detail mock) | B |
| Candidate drawer (People panel) | `WorkspaceCandidatesView.tsx:232` | a person in People | — | D |
| Review affected casting choices | `C/CastingRetirementReview.tsx` | delete role/slot | — | D |
| Download dialog | `C/slide-editor/DownloadDialog.tsx` | Share › Download | `editor-download` | export |
| Keyboard shortcuts | `SlideEditor.tsx:132` | ? key / icon | `editor-shortcuts` | E |
| Recent changes (history) | `SlideEditor.tsx:156` | save-status chip | — | E |
| Add a role | `C/slide-editor/SpecsMode.tsx` `AddRole` | rail › Role | `editor-add-role` | D |
| People in this project (invite) | `WorkspaceEditor.tsx:214` | Share › Invite | `editor-invite` | L |
| Share the lane (review links) | `WorkspaceEditor.tsx:222` + `ReviewLinksPanel` | Share › Review link | `editor-review-link` | G |
| Project settings popover | `C/slide-editor/WorkspaceMenus.tsx` (`bar-popover`) | editor bar | `editor-project-settings` | E |
| Share popover | `WorkspaceMenus.tsx` | editor bar | `editor-share-menu` | G |
| Slide popovers (add person, move, caption, alerts, facts, note, role, cover note, copy) | `C/slide-editor/Popover.tsx` in CastMode, PresentationMode, ProjectMode, SpecsMode, CopyLayer | slide stage | — | E |
| Upload tray | `C/slide-editor/UploadTray.tsx` | People panel | — | B |
| Claude prompt composer | `C/claude-prompts/PromptComposer.tsx` | Claude prompts panel | — | H |
| Action menus | `C/ui/Menu.tsx` `ActionMenu` (account, help, recent, project/series/role/assignment menus) | many | `account-menu`, `help-menu` | H (primitive) |
| View size menu | `C/ui/ViewSizeMenu.tsx` | Projects, Cast Library | — | F |
| Info tips | `C/ui/InfoTip.tsx` | ~12 screens | — | H (primitive) |
| Guest identity sheet | `C/guest/GuestSheets.tsx` `IdentitySheet` | guest comment/reaction | — | G |
| Guest comment thread | `GuestSheets.tsx` `PersonThread` | guest person bar | — | G |
| Guest video | `C/guest/GuestVideoModal.tsx` | guest play button | — | G |

## 4. Side panels

All workspace panels are `C/slide-editor/SideSheet.tsx` frames managed by `C/slide-editor/sheets/*` (stack, dock, groups).

| Panel | Renders | Opened from | Suite | Owner |
|---|---|---|---|---|
| People | `WorkspaceCandidatesView` | Project settings › People & uploads, "+" on a slide, tray | `editor-people`, `editor-people-library` | D / F |
| Brief & sources | `SpecsView` | Project settings | `editor-brief` | B |
| Project & logos | `ProjectSheet` | Project settings | `editor-project-panel` | E |
| Role | `RoleEditor` | a role on the slide | — | D |
| Add manually | `ManualCandidateSheet` | People › Add manually | — | D |
| Replace picture | `C/slide-editor/ReplacePicture.tsx` | card toolbar › Replace | — | C |
| Cast profile (global) | `GlobalSheets` → `CandidateDetailView` | any person | `editor-profile-panel` | I |
| Claude prompts | `C/claude-prompts/ClaudePromptsPanel.tsx` | Help › Claude prompts | — | H |
| Minimized dock + list | `C/slide-editor/sheets/MinimizedDock.tsx`, `MinimizedTray.tsx` | minimize on a panel | `editor-minimized` | I |
| Page right panel | `C/shell/PageFrame.tsx` `config-panel` | Projects, Cast Library, Settings, Processing, versions | `projects-filters` | H |

## 5. Action bars and toolbars

| Bar | Component | Suite | Owner |
|---|---|---|---|
| Slide bar (lanes, tools) | `SlideEditor.tsx:108` `se-bar` (`@container se-bar`) | `editor-*` | E |
| Slide / folder action bar | `C/slide-editor/SlideActionBar.tsx` (floating or docked) | — (needs a selection) | E / projects |
| Chosen folders dock | `ProjectList.tsx:478` `folder-dock` | — | projects |
| Person toolbar on a slide | `CastMode.tsx:214` | — | D |
| Frame toolbar | `FrameMode.tsx:130` | — | C |
| Page toolbars | Projects, Presentations, Cast Library | `projects`, `cast-library` | projects / F |
| Workspace continue bar | `C/workspace/StepFlow.tsx:63` | — | — |
| Guest bar, guest nav, guest person bar | `GuestPresentation.tsx:173–205` | `guest-review` | G |
| Responsive action bar (new primitive) | `C/ui/ActionBar.tsx` | `primitives-*` | H |

## 6. Tutorials and onboarding

| Piece | Component | Suite | Owner |
|---|---|---|---|
| Welcome guide | `C/onboarding/WelcomeGuide.tsx` | `home-welcome` | tutorials |
| Tours: workspace, cast, presentation, share, library | `C/onboarding/Tour.tsx`, `tours.ts` | `editor-tour` (workspace) | tutorials |
| Getting started checklist | `C/onboarding/GettingStarted.tsx` on Home | `home-welcome` | tutorials |
| Connect Claude guide | `C/start/ConnectClaudeGuide.tsx` | `presentation-start` | H |

## 7. Empty states

| Where | Component (class) | Suite |
|---|---|---|
| Home | `HomeView.tsx:163` `.home-empty` | — |
| Projects / folder | `ProjectList.tsx:461` `.empty-state`, `ProjectFolder.tsx:81` `.pf-empty` | — |
| Project overview | `ProjectOverview.tsx:160` `.ov-empty` | — |
| Cast Library / filters | `CastLibraryView.tsx:184`, `LibraryFacetFilters.tsx:87` | — |
| Cast profile | `CandidateDetailView.tsx:106` `.cp-empty` | — |
| Person profile | `PersonProfileView.tsx:94` | — |
| Presentations | `PresentationIndex.tsx:80, 93`; StudioApp `.global-empty` (fixture mode) | — |
| Processing | `ProcessingView.tsx:165, 255` `.processing-empty` | — |
| Logos | `LogoPanel.tsx:194, 198` | — |
| People panel / casting board / role editor / requirements | `WorkspaceCandidatesView.tsx:139`, `CastingBoard.tsx:244`, `RoleEditor.tsx:167`, `SpecsView.tsx:240` | — |
| Sources / review links / sharing | `FileSourceIntake.tsx:115`, `ReviewLinksPanel.tsx:154`, `ShareWorkspace.tsx:129–159` | — |
| Live stage / scenes | `LiveStage.tsx:49`, `SceneBreakdown.tsx:118, 227`, `SpecsScenes.tsx:65` | — |
| Slide editor (no roles, picker, tray, add person, chips) | `SlideEditor.tsx:95`, `CastMode.tsx:308, 453`, `AddPersonSlot.tsx:101`, `SpecsMode.tsx:118` | — |
| Lane share empty | `WorkspaceEditor.tsx:225` | `editor-review-link` |
| Claude prompts / upload tray | `ClaudePromptsPanel.tsx:96`, `UploadTray.tsx:112` | — |
| Guest state cards (unavailable, error, preparing) | `GuestReviewView.tsx:156–159` | — |

## Coverage

The suite captures 36 of the entries above, covering every page a producer reaches in a normal session and each
shared primitive. The rest need specific state (a selection, a failed job, a guest identity). The package that owns
each one adds it to `screens.ts` when it changes that screen; package O adds any still missing in its slice.
