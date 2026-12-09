// Placeholder home page. Real route table (/, /c/[category], /p/[slug], ...) is docs/05-system-design.md
// section 8.1, built out starting at the M1 walking skeleton (docs/PHASES.md).
export default function HomePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-8">
      <h1 className="text-3xl font-bold text-primary">Korza</h1>
      <p className="text-muted-foreground">Storefront shell is up. No pages are built yet.</p>
    </main>
  );
}
