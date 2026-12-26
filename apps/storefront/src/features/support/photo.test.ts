import { describe, expect, it, vi } from "vitest";

vi.mock("../returns/photo", () => ({
  PhotoError: class extends Error {},
  compressReturnPhoto: vi.fn(),
}));
import { MAX_TICKET_PHOTOS, ticketPhotoPath } from "./photo";

describe("ticket photo names", () => {
  it("match the storage policy shape customers/{uid}/tickets/{uuid}.webp", () => {
    const uid = "5a229000-0000-7000-8000-000000000001";
    const f = "5a229000-0000-7000-8000-0000000000a1";
    expect(ticketPhotoPath(uid, f)).toBe(`customers/${uid}/tickets/${f}.webp`);
    expect(ticketPhotoPath(uid, f)).toMatch(
      /^customers\/[0-9a-f-]{36}\/tickets\/[0-9a-f-]{36}\.webp$/,
    );
  });
  it("allows three pictures, the same cap as the database", () =>
    expect(MAX_TICKET_PHOTOS).toBe(3));
});
