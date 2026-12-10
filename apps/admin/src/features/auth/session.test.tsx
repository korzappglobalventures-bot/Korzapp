import { act, render, screen } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSession, resetSupabaseMock, supabaseMock } from "../../test/supabase-mock";
import { SessionProvider, useSession } from "./session";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

function Probe() {
  const { session, ready } = useSession();
  return <p>{ready ? (session?.user.id ?? "signed-out") : "not-ready"}</p>;
}

describe("SessionProvider", () => {
  beforeEach(resetSupabaseMock);

  it("is not ready until the first auth event, then exposes the session", () => {
    let emit: (session: Session | null) => void = () => {};
    supabaseMock.auth.onAuthStateChange.mockImplementation((listener) => {
      emit = (session) => listener("INITIAL_SESSION", session);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    expect(screen.getByText("not-ready")).toBeTruthy();

    act(() => emit(fakeSession()));
    expect(screen.getByText("user-1")).toBeTruthy();

    act(() => emit(null));
    expect(screen.getByText("signed-out")).toBeTruthy();
  });

  it("stops listening when it unmounts", () => {
    const unsubscribe = vi.fn();
    supabaseMock.auth.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe } },
    });
    const { unmount } = render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    expect(unsubscribe).not.toHaveBeenCalled();
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("defaults to signed out and not ready outside a provider", () => {
    render(<Probe />);
    expect(screen.getByText("not-ready")).toBeTruthy();
  });
});
