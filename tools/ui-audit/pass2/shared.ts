// Helpers for the audit pass-2 manifest entries (tools/ui-audit/pass2/*.ts). Fixtures follow the apps' own zod
// parsers; nothing here talks to a database (tests/e2e/helpers/mock-backend.ts answers every request).
import { failWith, type MockFixture } from "../../../tests/e2e/helpers/mock-backend";
import type { AuditEntry } from "../manifest";

/** A request that never answers: the screen stays in its loading state (use with `holdLoading: true`). */
export const hold = (): MockFixture => () => new Promise<never>(() => {});

/** The usual answers for a failing read and a refused permission (PostgREST error shape, code P0001). */
export const boom = failWith(500, "boom");
export const forbidden = failWith(403, "forbidden");

export const seller = (
  id: string,
  path: string,
  note: string,
  fixtures: Record<string, MockFixture>,
  extra: Partial<AuditEntry> = {},
): AuditEntry => ({ id: `seller.${id}`, app: "seller", path, note, fixtures, ...extra });

export const admin = (
  id: string,
  path: string,
  note: string,
  fixtures: Record<string, MockFixture>,
  extra: Partial<AuditEntry> = {},
): AuditEntry => ({
  id: `admin.${id}`,
  app: "admin",
  path,
  note,
  fixtures,
  aal: "aal2",
  ...extra,
});
