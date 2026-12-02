import { CASTING_OUTPUTS, isCastingOutput, type CastingOutput } from '../../../../packages/domain/src/casting-types';
import type { PresentationSeries } from '../../../../packages/domain/src/review-types';
import { isCurrentTemplate } from './template-names';

/** The workspace's three presentations, widest first (owner decision 2026-12-02): Shortlist holds everyone cast,
 * Selection the people picked from it, Final the picked Main and Backup. Each is its own series with its own versions,
 * downloads and review links. */
export type Lane = CastingOutput;
export const LANES = CASTING_OUTPUTS;
export const isLane = isCastingOutput;
export const LANE_LABEL: Record<Lane, string> = { shortlist: 'Shortlist', selection: 'Selection', final: 'Final' };
/** The printed name of each presentation (the default series title and the 1.4.4 cover heading). */
export const LANE_TITLE: Record<Lane, string> = { shortlist: 'Cast Shortlist', selection: 'Cast Selection', final: 'Final Cast' };
export const laneTitle = (lane: Lane | string) => isLane(lane) ? LANE_TITLE[lane] : 'Presentation';
export const LANE_HINT: Record<Lane, string> = {
  shortlist: 'Everyone cast on the project. Pick people for the Selection.',
  selection: 'The people picked from the Shortlist.',
  final: 'The Main and Backup of the Selection in each slot.',
};
/** Where a person lands when added in a lane, so they show in that lane straight away. */
export const laneAddsPicked = (lane: Lane) => lane !== 'shortlist';
export const laneDefaultPosition = (lane: Lane): 'option' | 'backup' => lane === 'final' ? 'backup' : 'option';

/** The lane's series: an active series of that output, preferring an external audience (shareable) and the current
 * template. Null until the lane is first generated, shared or given a cover note. */
export function laneSeries(series: readonly PresentationSeries[], lane: Lane): PresentationSeries | null {
  const rows = series.filter(row => row.output_type === lane && !row.archived);
  const score = (row: PresentationSeries) => (row.audience_snapshot?.scope === 'external' ? 2 : 0) + (isCurrentTemplate(row.template_version) ? 1 : 0);
  return [...rows].sort((a, b) => score(b) - score(a))[0] ?? null;
}
