import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center px-6 py-16 text-center bg-background text-foreground">
      <div className="max-w-md space-y-5">
        <div className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20">
          404 · Page Not Found
        </div>
        <h1 className="text-3xl font-black tracking-tight">
          We couldn&apos;t find that page.
        </h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          The URL may have moved or no longer exists. Explore Adzunova using one of the links below.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/"
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 !text-white text-xs font-bold transition"
          >
            Go Home
          </Link>
          <Link
            href="/for-brands"
            className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold transition"
          >
            For Brands
          </Link>
          <Link
            href="/for-creators"
            className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold transition"
          >
            For Creators
          </Link>
          <Link
            href="/pricing"
            className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold transition"
          >
            Pricing
          </Link>
        </div>
      </div>
    </div>
  );
}
