import Link from "next/link";

export default function NotFound() {
  return (
    <div className="py-16">
      <p className="slug text-fg-400">404</p>
      <h1 className="mt-2 display-lg text-fg-100">No such page.</h1>
      <Link href="/" className="mt-4 inline-block slug text-amber-400 hover:underline">
        ← Back to the overview
      </Link>
    </div>
  );
}
