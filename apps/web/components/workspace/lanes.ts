import { CASTING_OUTPUTS, isCastingOutput, type CastingOutput } from '../../../../packages/domain/src/casting-types';
import type { PresentationSeries } from '../../../../packages/domain/src/review-types';
import { isCurrentTemplate } from './template-names';

/** The workspace's three presentations, widest first. Since m69d (owner decision 2026-12-07) they read
 * Selection → Shortlist → Final: the Selection holds everyone cast, the Shortlist the people picked from it, Final the
 * people pushed there (each Main or Backup). Each is its own series with its own versions, downloads and review links.
 * The keys are the stored lane ids and never change ('shortlist' = the Selection lane, 'selection' = the Shortlist lane),
 * so saved series and links keep their people; every label comes from the maps below. */
export type Lane = CastingOutput;
export const LANES = CASTING_OUTPUTS;
export const isLane = isCastingOutput;
export const LANE_LABEL: Record<Lane, string> = { shortlist: 'Selection', selection: 'Shortlist', final: 'Final' };
/** The printed name of each presentation (the default series title and the 1.4.4 cover heading). */
export const LANE_TITLE: Record<Lane, string> = { shortlist: 'Cast Selection', selection: 'Cast Shortlist', final: 'Final Cast' };
export const laneTitle = (lane: Lane | string) => isLane(lane) ? LANE_TITLE[lane] : 'Presentation';
export const LANE_HINT: Record<Lane, string> = {
  shortlist: 'Everyone cast on the project. Star people to add them to the Shortlist.',
  selection: 'The people picked from the Selection. Star them again to push them to Final.',
  final: 'The people pushed to Final, each as Main or Backup. A slide can have several Mains.',
};
/** Where a person lands when added in a lane, so they show in that lane straight away. */
export const laneAddsPicked = (lane: Lane) => lane !== 'shortlist';
/** Final decides Main/Backup itself (Main when the slot has none, else Backup); the other lanes add as Option. */
export const laneDefaultPosition = (_lane: Lane): 'option' => 'option';

/** The lane's series: an active series of that output, preferring an external audience (shareable) and the current
 * template. Null until the lane is first generated, shared or given a cover note. */
export function laneSeries(series: readonly PresentationSeries[], lane: Lane): PresentationSeries | null {
  const rows = series.filter(row => row.output_type === lane && !row.archived);
  const score = (row: PresentationSeries) => (row.audience_snapshot?.scope === 'external' ? 2 : 0) + (isCurrentTemplate(row.template_version) ? 1 : 0);
  return [...rows].sort((a, b) => score(b) - score(a))[0] ?? null;
}
