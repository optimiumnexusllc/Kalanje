/** Motif géométrique discret inspiré du bogolan, teinté par la couleur du texte courant. */
export function BogolanPattern({ opacity = 0.08 }: { opacity?: number }) {
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full text-sidebar-fg" aria-hidden style={{ opacity }}>
      <defs>
        <pattern id="k-bogolan-p" width="56" height="56" patternUnits="userSpaceOnUse">
          <path d="M28 4 L52 28 L28 52 L4 28 Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M28 16 L40 28 L28 40 L16 28 Z" fill="none" stroke="currentColor" strokeWidth="1" />
          <circle cx="28" cy="28" r="2.2" fill="currentColor" />
          <path d="M0 28 h6 M50 28 h6 M28 0 v6 M28 50 v6" stroke="currentColor" strokeWidth="1.2" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#k-bogolan-p)" />
    </svg>
  );
}
