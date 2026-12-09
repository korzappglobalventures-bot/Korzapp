import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  component: () => (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-8 text-foreground">
      <h1 className="text-3xl font-bold text-primary">Korza Admin</h1>
      <p className="text-muted-foreground">Admin panel shell is up. No screens are built yet.</p>
    </main>
  ),
});
