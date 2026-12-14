import React from "react";

export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="VetoDesk Six-Gate Clearing Seal"
      className="shrink-0"
    >
      <rect x="2" y="2" width="60" height="60" rx="12" fill="#141518" />
      <rect
        x="3"
        y="3"
        width="58"
        height="58"
        rx="11"
        stroke="#F7F5F0"
        strokeOpacity="0.18"
        strokeWidth="1.5"
      />
      <rect x="11" y="16" width="4" height="32" rx="1.5" fill="#F7F5F0" fillOpacity="0.35" />
      <rect x="19" y="16" width="4" height="32" rx="1.5" fill="#F7F5F0" fillOpacity="0.52" />
      <rect x="27" y="14" width="5" height="36" rx="1.5" fill="#C84B24" />
      <rect x="36" y="14" width="5" height="36" rx="1.5" fill="#1F549E" />
      <rect x="45" y="16" width="4" height="32" rx="1.5" fill="#0F7B53" />
      <rect x="52" y="16" width="3" height="32" rx="1.5" fill="#F7F5F0" fillOpacity="0.88" />
      <path d="M9 32H49" stroke="#F7F5F0" strokeWidth="2.2" strokeLinecap="round" />
      <path
        d="M29.5 32L29.5 48L22 52"
        stroke="#C84B24"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="47" cy="32" r="3" fill="#0F7B53" stroke="#F7F5F0" strokeWidth="1.2" />
    </svg>
  );
}

