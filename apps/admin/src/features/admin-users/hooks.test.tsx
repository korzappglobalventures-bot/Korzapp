import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { done, requestGrant } = vi.hoisted(() => ({ done: vi.fn(), requestGrant: vi.fn() }));
vi.mock("../shell/done-toast", () => ({ useDoneToast: () => done }));
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), requestGrant }));

import { useRequestGrant } from "./hooks";

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
  >
    {children}
  </QueryClientProvider>
);
const args = { phone: "9999965502", roleCode: "ops_admin", reason: "", key: "k" } as never;

beforeEach(() => {
  done.mockReset();
  requestGrant.mockReset();
});

describe("useRequestGrant", () => {
  it("shows the success toast only when a request was really made", async () => {
    requestGrant.mockResolvedValue({ found: true, request: {}, invite_expiry_days: 3 });
    const { result } = renderHook(() => useRequestGrant(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(args);
    });
    await waitFor(() => expect(done).toHaveBeenCalledWith("adminUsers.grantRequested"));
  });

  it("shows no success toast when the number was not found (an answer, not an error)", async () => {
    requestGrant.mockResolvedValue({ found: false });
    const { result } = renderHook(() => useRequestGrant(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(args);
    });
    expect(done).not.toHaveBeenCalled();
  });
});
