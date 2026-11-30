/** The Larkspur mark: a flower spike in a clay roundel. */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <circle cx="16" cy="16" r="16" fill="#9a4526" />
      <path d="M16 26.5V12" stroke="#f6ead9" strokeWidth="1.4" strokeLinecap="round" />
      <ellipse cx="16" cy="7.6" rx="1.6" ry="2.1" fill="#f6ead9" />
      <ellipse cx="13.4" cy="11.6" rx="2.3" ry="1.7" fill="#f6ead9" />
      <ellipse cx="18.6" cy="11.6" rx="2.3" ry="1.7" fill="#f6ead9" />
      <ellipse cx="12.9" cy="15.9" rx="2.7" ry="1.9" fill="#f6ead9" />
      <ellipse cx="19.1" cy="15.9" rx="2.7" ry="1.9" fill="#f6ead9" />
      <path d="M16 22c-2.6-.2-4.4-1.4-5-3.2 2.4 0 4.2.9 5 3.2Zm0 0c2.6-.2 4.4-1.4 5-3.2-2.4 0-4.2.9-5 3.2Z" fill="#c9d0b6" />
    </svg>
  );
}
