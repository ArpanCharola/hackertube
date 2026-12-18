export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="9" fill="#0b50ff" />
      <path d="M12.5 9.5v13l10.5-6.5z" fill="#fff" />
    </svg>
  );
}
