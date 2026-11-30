import type { ReactNode } from 'react';

function Icon({ size = 18, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function TruckIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M3 6.5h10.5v9H3zM13.5 10h4l3 3v2.5h-7" />
      <circle cx="7" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </Icon>
  );
}

export function ReturnIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M9 7 5 11l4 4" />
      <path d="M5 11h9.5a4.5 4.5 0 0 1 0 9H12" />
    </Icon>
  );
}

export function LeafIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14Z" />
      <path d="M5 19 13 11" />
    </Icon>
  );
}

export function LockIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </Icon>
  );
}

export function SlidersIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </Icon>
  );
}

export function CheckIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Icon>
  );
}

/** The three promises repeated across the shop. */
export function Perks() {
  return (
    <ul className="perks">
      <li>
        <TruckIcon /> Free delivery over £40
      </li>
      <li>
        <ReturnIcon /> 30-day returns
      </li>
      <li>
        <LeafIcon /> Made in small batches
      </li>
    </ul>
  );
}
