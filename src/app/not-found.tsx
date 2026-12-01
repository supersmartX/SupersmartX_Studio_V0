import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas text-text-primary p-4">
      <div className="text-center space-y-6 max-w-md">
        <p className="text-7xl font-semibold tracking-tight" aria-hidden="true">404</p>
        <h1 className="text-xl font-medium">Page not found</h1>
        <p className="text-text-secondary text-sm leading-relaxed">
          The page you are looking for does not exist or has been moved.
        </p>
        <Link
          href="/"
          className="inline-flex items-center justify-center h-11 px-6 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-all"
        >
          Back to Home
        </Link>
      </div>
    </div>
  );
}
