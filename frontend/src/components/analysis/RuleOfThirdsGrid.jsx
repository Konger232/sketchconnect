// Faint rule-of-thirds guide lines overlaid on the capture preview so the
// sketcher can frame the shot with classical composition in mind before
// picking a focal point. Purely visual -- 1px lines, 70% transparent (30%
// opaque) white, so they read on both light and dark photos without being
// heavy-handed. pointer-events-none so it never blocks taps meant for
// whatever sits above it (e.g. a focal-point picker).
//
// svg: draw it as SVG lines, for use inside an <svg> layer such as
// ImagePanel's (viewBox 0 0 1000 1000). A <div> inside an <svg> is not
// drawn, so the grid did not show on Capture's Outline, Tips and More
// (December 8, 2026).
export default function RuleOfThirdsGrid({ svg = false }) {
  const stops = [33.333, 66.667]
  if (svg) {
    const line = { stroke: 'rgba(255,255,255,0.3)', strokeWidth: 1, vectorEffect: 'non-scaling-stroke' }
    return (
      <g pointerEvents="none" aria-hidden="true">
        <rect x="0" y="0" width="1000" height="1000" fill="none" {...line} />
        {stops.map((pct) => <line key={`v-${pct}`} x1={pct * 10} y1="0" x2={pct * 10} y2="1000" {...line} />)}
        {stops.map((pct) => <line key={`h-${pct}`} x1="0" y1={pct * 10} x2="1000" y2={pct * 10} {...line} />)}
      </g>
    )
  }
  return (
    <div className="pointer-events-none absolute inset-0 border border-white/30">
      {stops.map((pct) => (
        <div
          key={`v-${pct}`}
          className="absolute inset-y-0 w-px bg-white/30"
          style={{ left: `${pct}%` }}
        />
      ))}
      {stops.map((pct) => (
        <div
          key={`h-${pct}`}
          className="absolute inset-x-0 h-px bg-white/30"
          style={{ top: `${pct}%` }}
        />
      ))}
    </div>
  )
}
