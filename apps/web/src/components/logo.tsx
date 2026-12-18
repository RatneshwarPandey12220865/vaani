import Link from "next/link";

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="flex items-baseline gap-2">
      <span className="font-display text-2xl font-semibold tracking-tight text-brand-800">Vaani</span>
      <span className="text-sm text-marigold-500" lang="hi">
        वाणी
      </span>
    </Link>
  );
}
