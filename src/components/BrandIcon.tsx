import React from "react";

interface BrandIconProps {
  size?: number;
  className?: string;
}

/** Option C Circular Badge Icon (sky-blue gradient circle + crisp up/down dual arrows) */
export const BrandIcon: React.FC<BrandIconProps> = ({ size = 20, className = "" }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    className={className}
    aria-label="Etier"
  >
    <defs>
      <linearGradient id="etDropBg" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#00B8FF" />
        <stop offset="55%" stopColor="#0086E0" />
        <stop offset="100%" stopColor="#005CB2" />
      </linearGradient>
      <radialGradient id="etDropShine" cx="30%" cy="22%" r="60%">
        <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
        <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle cx="32" cy="32" r="30" fill="url(#etDropBg)" />
    <circle cx="32" cy="32" r="30" fill="url(#etDropShine)" />
    <path
      d="M22.5 11.5C21.5 10.2 19.5 10.2 18.5 11.5L9.2 24.2C8.1 25.7 9.2 27.8 11.1 27.8H16V50.5C16 52.4 17.6 54 19.5 54H21.5C23.4 54 25 52.4 25 50.5V27.8H29.9C31.8 27.8 32.9 25.7 31.8 24.2L22.5 11.5Z"
      fill="#FFFFFF"
    />
    <path
      d="M41.5 52.5C42.5 53.8 44.5 53.8 45.5 52.5L54.8 39.8C55.9 38.3 54.8 36.2 52.9 36.2H48V13.5C48 11.6 46.4 10 44.5 10H42.5C40.6 10 39 11.6 39 13.5V36.2H34.1C32.2 36.2 31.1 38.3 32.2 39.8L41.5 52.5Z"
      fill="#DCF2FF"
    />
  </svg>
);
