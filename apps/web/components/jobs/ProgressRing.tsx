/** A small progress ring. `percent` null spins (the step has nothing to measure yet). Decorative unless `label` is given. */
export function ProgressRing({ percent, size = 28, stroke = 3, label, tone = 'active' }: { percent: number | null; size?: number; stroke?: number; label?: string;
  tone?: 'active' | 'succeeded' | 'failed' }) {
  const radius = (size - stroke) / 2; const circumference = 2 * Math.PI * radius;
  const shown = percent === null ? 0.25 : Math.max(0, Math.min(100, percent)) / 100;
  return <span className="progress-ring" data-tone={tone} data-spinning={percent === null || undefined} style={{ width: size, height: size }}
    {...(label ? { role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, ...(percent === null ? {} : { 'aria-valuenow': Math.round(percent) }) } : { 'aria-hidden': true })}>
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle className="progress-ring-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none" />
      <circle className="progress-ring-fill" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none" strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - shown)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
  </span>;
}
