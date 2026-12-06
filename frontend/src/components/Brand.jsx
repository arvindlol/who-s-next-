/**
 * Shortlyst logo and name.
 */
/** Logo mark and product name. `light` is for dark backgrounds; `subtitle` adds a second line. */
export default function Brand({ light = false, subtitle }) {
  return (
    <span className={`brand${light ? ' brand--light' : ''}`}>
      <span className="brand__mark" aria-hidden="true">
        <svg viewBox="0 0 28 28" fill="none">
          <path d="M4 7h20M8 14h12" stroke={light ? '#1f4e85' : '#ffffff'} strokeWidth="3" strokeLinecap="round" />
          <path d="M12 21h4" stroke="#ffc400" strokeWidth="3" strokeLinecap="round" />
        </svg>
      </span>
      {subtitle ? <span>Shortlyst<small>{subtitle}</small></span> : 'Shortlyst'}
    </span>
  )
}
