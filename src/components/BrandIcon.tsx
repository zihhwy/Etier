import React from "react";

interface BrandIconProps {
  size?: number;
  className?: string;
}

/** Flat minimalist circular badge icon (solid modern azure circle + crisp pure-white dual arrows) */
export const BrandIcon: React.FC<BrandIconProps> = ({ size = 20, className = "" }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    className={className}
    aria-label="Etier"
  >
    <circle cx="32" cy="32" r="30" fill="#0A84FF" />
    <path
      d="M22 46V19M22 19L13.5 27.5M22 19L30.5 27.5"
      stroke="#FFFFFF"
      strokeWidth="5.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M42 18V45M42 45L33.5 36.5M42 45L50.5 36.5"
      stroke="#FFFFFF"
      strokeWidth="5.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
