export function AdminLogo({ size = 40 }: { size?: number }) {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      <span className="relative inline-flex shrink-0 items-center justify-center">
        <img
          src="/favicon/logo/android-chrome-192x192.png"
          alt="Adzunova"
          width={size}
          height={size}
          loading="eager"
          decoding="async"
          className="block shrink-0 object-contain dark:hidden"
          style={{ width: `${size}px`, height: `${size}px` }}
        />
        <img
          src="/favicon/logo/android-chrome-w-192x192.png"
          alt="Adzunova"
          width={size}
          height={size}
          loading="eager"
          decoding="async"
          className="hidden shrink-0 object-contain dark:block"
          style={{ width: `${size}px`, height: `${size}px` }}
        />
      </span>
      <span
        className="text-2xl font-black tracking-tight"
        style={{ color: 'var(--text-primary)' }}
      >
        Adzunova
      </span>
    </div>
  );
}
