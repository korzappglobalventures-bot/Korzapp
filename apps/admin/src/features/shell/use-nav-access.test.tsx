import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, setPermissions } from "../../test/supabase-mock";
import { useNavGroups } from "./use-nav-access";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const itemKeys = (groups: ReturnType<typeof useNavGroups>) =>
  groups.flatMap((g) => g.items.map((i) => i.key));

beforeEach(() => resetSupabaseMock());

describe("useNavGroups", () => {
  it("shows only the items the person holds a key for, and drops empty groups", async () => {
    setPermissions(["sellers.kyc.review", "tickets.manage"]);
    const { result } = renderHook(() => useNavGroups(), { wrapper });
    await waitFor(() => expect(itemKeys(result.current)).toContain("kyc"));
    expect(itemKeys(result.current)).toEqual(["dashboard", "kyc", "support"]);
    expect(result.current.map((g) => g.key)).toEqual(["overview", "sellers", "support"]);
  });

  it("shows an item when any one of its keys is held", async () => {
    setPermissions(["fees.approve"]);
    const { result } = renderHook(() => useNavGroups(), { wrapper });
    await waitFor(() => expect(itemKeys(result.current)).toContain("fees"));
    expect(itemKeys(result.current)).not.toContain("finance");
  });

  it("shows the everyday items while the answers are still loading", () => {
    setPermissions(["orders.view"]);
    const { result } = renderHook(() => useNavGroups(), { wrapper });
    expect(itemKeys(result.current)).toEqual(["dashboard"]);
  });

  it("does not hide anything when the check itself fails", async () => {
    setPermissions("error");
    const { result } = renderHook(() => useNavGroups(), { wrapper });
    await waitFor(() => expect(itemKeys(result.current).length).toBeGreaterThan(20));
  });
});
