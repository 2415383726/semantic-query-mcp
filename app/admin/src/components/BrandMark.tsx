interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = "w-7 h-7" }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="7" fill="#0b5cad" />
      <rect x="6.5" y="7" width="8" height="8" rx="1.8" fill="#ffffff" />
      <rect x="17.5" y="7" width="8" height="8" rx="1.8" fill="#9bc3eb" />
      <rect x="6.5" y="18" width="8" height="7" rx="1.8" fill="#9bc3eb" />
      <path
        d="M17.5 19.8C17.5 18.8059 18.3059 18 19.3 18H23.7C24.6941 18 25.5 18.8059 25.5 19.8V23.2C25.5 24.1941 24.6941 25 23.7 25H19.3C18.3059 25 17.5 24.1941 17.5 23.2V19.8Z"
        stroke="#ffffff"
        strokeWidth="1.75"
      />
      <path d="M14.5 11H17.5M10.5 15V18" stroke="#eaf3fc" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}
