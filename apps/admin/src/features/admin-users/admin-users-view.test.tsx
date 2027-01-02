import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const U1 = "e1120000-0000-7000-8000-000000000001";
const U2 = "e1120000-0000-7000-8000-000000000002";

const role = (over: Record<string, unknown> = {}) => ({
  source: "membership",
  id: "m-1",
  role_code: "ops_admin",
  status: "active",
  granted_at: "2026-12-10T10:00:00Z",
  version: 3,
  invite_expires_at: null,
  invite_expired: false,
  ...over,
});
const person = (over: Record<string, unknown> = {}) => ({
  user_id: U1,
  display_name: "Asha Rao",
  masked_phone: "+91 ******7701",
  profile_status: "active",
  mfa_verified: true,
  open_request: false,
  roles: [role()],
  ...over,
});
const request = (over: Record<string, unknown> = {}) => ({
  id: "q-1",
  kind: "grant",
  version: 1,
  status: "requested",
  role_code: "finance_maker",
  target: { user_id: U2, display_name: "Ravi Kumar", masked_phone: "+91 ******7702" },
  requested_by: { user_id: U1, display_name: "Asha Rao" },
  requested_at: "2026-12-14T10:00:00Z",
  expires_at: "2026-12-21T10:00:00Z",
  reason: "joins finance",
  decided_at: null,
  decision_reason: null,
  decided_by: null,
  can_decide: true,
  can_cancel: false,
  ...over,
});
const roles = {
  roles: [
    {
      code: "super_admin",
      description: null,
      is_system: true,
      permissions: ["admins.manage", "orders.view"],
      holders: 2,
    },
    {
      code: "ops_admin",
      description: null,
      is_system: true,
      permissions: ["orders.view"],
      holders: 1,
    },
    {
      code: "finance_maker",
      description: null,
      is_system: true,
      permissions: ["fees.edit"],
      holders: 0,
    },
  ],
  permission_keys: ["admins.manage", "fees.edit", "orders.view"],
  draft: true,
  invite_expiry_days: 3,
  request_expiry_days: 7,
};

type Reply = { data: unknown; error: unknown };
function serve(handlers: Record<string, (args: Record<string, unknown>) => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    return h
      ? h((args ?? {}) as Record<string, unknown>)
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const ok = (data: unknown) => () => ({ data, error: null });
const fail = (message: string) => () => ({ data: null, error: { message } });
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);

const baseHandlers = {
  admin_staff_list: ok({
    items: [
      person(),
      person({
        user_id: U2,
        display_name: null,
        masked_phone: "+91 ******7702",
        mfa_verified: false,
        open_request: true,
        roles: [
          role({ id: "7", source: "legacy", role_code: "super_admin" }),
          role({ id: "m-2", status: "invited", version: 1, role_code: "finance_maker" }),
        ],
      }),
    ],
    next: null,
  }),
  admin_roles_list: ok(roles),
  admin_staff_requests: ok({ items: [request()], next: null }),
};

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("AdminUsersView", () => {
  it("lists real staff from the server: masked phone, roles with status, legacy label, two-step state", async () => {
    serve(baseHandlers);
    renderApp("/admin-users");
    await screen.findByRole("heading", { name: "Staff access" });
    await screen.findByText("Asha Rao");
    expect(screen.getByText("+91 ******7701")).toBeTruthy();
    expect(screen.getByText("Name not set")).toBeTruthy();
    expect(screen.getByText("set by hand")).toBeTruthy();
    expect(screen.getByText("Request waiting")).toBeTruthy();
    expect(screen.getAllByText("Not set up").length).toBe(1);
    // nothing from the old mock is left
    expect(screen.queryByText("Priyanka Deshmukh")).toBeNull();
    expect(screen.queryByRole("tab", { name: /IP allow-list/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(/9999977\d{3}/);
  });

  it("still lists the staff when a person holds a role but has no profile row (0305)", async () => {
    serve({
      ...baseHandlers,
      admin_staff_list: ok({
        items: [
          person(),
          person({
            user_id: U2,
            display_name: null,
            masked_phone: null,
            profile_status: "no_profile",
            roles: [role({ id: "m-9", role_code: "finance_checker" })],
          }),
          // a database that has not got 0305 yet sends null; the page must still load
          person({ user_id: "u-3", display_name: null, masked_phone: null, profile_status: null }),
        ],
        next: null,
      }),
    });
    renderApp("/admin-users");
    await screen.findByText("Asha Rao");
    expect(screen.queryByText("Could not load the staff list")).toBeNull();
    expect(screen.getAllByText(/No profile yet/).length).toBe(2);
    expect(screen.getAllByText("Name not set").length).toBe(2);
  });

  it("shows a plain message when the server refuses", async () => {
    serve({ ...baseHandlers, admin_staff_list: fail("forbidden") });
    renderApp("/admin-users");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("asks for access with the exact number, shows the invitation length and the out-of-band warning first", async () => {
    const user = userEvent.setup();
    serve({
      ...baseHandlers,
      staff_request_grant: ok({
        found: true,
        request: request({ can_decide: false, can_cancel: true }),
        invite_expiry_days: 3,
      }),
    });
    renderApp("/admin-users");
    await user.click(await screen.findByRole("button", { name: "Request access" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByText(/The invitation lasts 3 days/)).toBeTruthy(),
    );
    expect(
      within(dialog).getByText(/confirm in person or on a call you already trust/i),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(within(dialog).getByText("Enter a 10-digit phone number.")).toBeTruthy();
    expect(calls("staff_request_grant")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Phone number/), "9999977702");
    await user.selectOptions(within(dialog).getByLabelText(/Role/), "finance_maker");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));
    await within(dialog).findByText("Request sent. A second admin must approve it.");
    const sent = calls("staff_request_grant")[0]!;
    expect(sent).toMatchObject({ p_phone: "9999977702", p_role_code: "finance_maker" });
    expect(typeof sent.p_idempotency_key).toBe("string");
  });

  it("gives one stable message for an unknown number, with no hint about why", async () => {
    const user = userEvent.setup();
    serve({ ...baseHandlers, staff_request_grant: ok({ found: false }) });
    renderApp("/admin-users");
    await user.click(await screen.findByRole("button", { name: "Request access" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Phone number/), "9999900099");
    await user.selectOptions(within(dialog).getByLabelText(/Role/), "ops_admin");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(
      await within(dialog).findByText(
        "No account that can receive this role was found for that number.",
      ),
    ).toBeTruthy();
  });

  it("approves a request another admin made, with the version it saw and the out-of-band reminder", async () => {
    const user = userEvent.setup();
    serve({
      ...baseHandlers,
      staff_decide_request: ok(request({ status: "approved", can_decide: false })),
    });
    renderApp("/admin-users");
    await user.click(await screen.findByRole("tab", { name: "Pending approvals" }));
    await screen.findByText(/Grant a role · Finance maker/);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByText(/Confirm in person or on a trusted call/)).toBeTruthy(),
    );
    await user.click(within(dialog).getByRole("button", { name: "Approve request" }));
    await waitFor(() => expect(calls("staff_decide_request")).toHaveLength(1));
    expect(calls("staff_decide_request")[0]).toMatchObject({
      p_request_id: "q-1",
      p_decision: "approve",
      p_expected_version: 1,
    });
  });

  it("will not reject without a reason", async () => {
    const user = userEvent.setup();
    serve({ ...baseHandlers, staff_decide_request: ok(request({ status: "rejected" })) });
    renderApp("/admin-users");
    await user.click(await screen.findByRole("tab", { name: "Pending approvals" }));
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Reject request" }));
    expect(within(dialog).getByText("Write a reason before continuing.")).toBeTruthy();
    expect(calls("staff_decide_request")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reason for this action/), "not needed");
    await user.click(within(dialog).getByRole("button", { name: "Reject request" }));
    await waitFor(() => expect(calls("staff_decide_request")).toHaveLength(1));
    expect(calls("staff_decide_request")[0]).toMatchObject({
      p_decision: "reject",
      p_reason: "not needed",
    });
  });

  it("offers no Approve button on a request the viewer cannot decide, and says why", async () => {
    const user = userEvent.setup();
    serve({
      ...baseHandlers,
      admin_staff_requests: ok({ items: [request({ can_decide: false })], next: null }),
    });
    renderApp("/admin-users");
    await user.click(await screen.findByRole("tab", { name: "Pending approvals" }));
    await screen.findByText("Another admin must decide this.");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("shows the server's words when a decision is refused", async () => {
    const user = userEvent.setup();
    serve({ ...baseHandlers, staff_decide_request: fail("last_super_admin") });
    renderApp("/admin-users");
    await user.click(await screen.findByRole("tab", { name: "Pending approvals" }));
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Approve request" }));
    expect(
      await within(dialog).findByText(
        "This is the last super admin who can sign in. Add another one first.",
      ),
    ).toBeTruthy();
  });

  it("opens a person, needs a reason to suspend, and says when a second person is needed", async () => {
    const user = userEvent.setup();
    serve({
      ...baseHandlers,
      admin_staff_detail: ok({
        user_id: U1,
        display_name: "Asha Rao",
        masked_phone: "+91 ******7701",
        profile_status: "active",
        mfa_verified: true,
        can_enrol: true,
        roles: [role({ granted_by: { user_id: U2, display_name: "Ravi Kumar" } })],
        requests: [],
        history: [
          {
            at: "2026-12-10T10:00:00Z",
            action: "identity.staff.grant",
            reason: null,
            role_code: "ops_admin",
            actor: { user_id: U2, display_name: "Ravi Kumar" },
          },
        ],
      }),
      staff_suspend: ok({ executed: false, request: request({ kind: "suspend" }) }),
    });
    renderApp("/admin-users");
    const rows = await screen.findAllByRole("button", { name: "Open" });
    await user.click(rows[0]!);
    const detail = await screen.findByRole("dialog");
    await within(detail).findByText(/Granted/);
    expect(within(detail).getByText(/Approved and invited/)).toBeTruthy();
    expect(calls("admin_staff_detail")[0]).toMatchObject({ p_user_id: U1 });
    await user.click(within(detail).getByRole("button", { name: "Suspend" }));
    const confirm = (await screen.findAllByRole("dialog")).at(-1)!;
    await user.click(within(confirm).getByRole("button", { name: "Suspend role" }));
    expect(within(confirm).getByText("Write a reason before continuing.")).toBeTruthy();
    expect(calls("staff_suspend")).toHaveLength(0);
    await user.type(within(confirm).getByLabelText(/Reason for this action/), "left the team");
    await user.click(within(confirm).getByRole("button", { name: "Suspend role" }));
    await waitFor(() => expect(calls("staff_suspend")).toHaveLength(1));
    expect(calls("staff_suspend")[0]).toMatchObject({
      p_membership_id: "m-1",
      p_reason: "left the team",
      p_expected_version: 3,
    });
    expect(
      await screen.findByText("This needs a second person. It was sent to Pending approvals."),
    ).toBeTruthy();
  });

  it("removes a hand-made (legacy) grant by its row id and no version", async () => {
    const user = userEvent.setup();
    serve({
      ...baseHandlers,
      admin_staff_detail: ok({
        user_id: U2,
        display_name: null,
        masked_phone: "+91 ******7702",
        profile_status: "active",
        mfa_verified: false,
        can_enrol: false,
        roles: [role({ id: "7", source: "legacy", role_code: "support_agent", version: 1 })],
        requests: [],
        history: [],
      }),
      staff_remove: ok({ executed: true, result: {} }),
    });
    renderApp("/admin-users");
    const rows = await screen.findAllByRole("button", { name: "Open" });
    await user.click(rows[1]!);
    const detail = await screen.findByRole("dialog");
    await within(detail).findByText(/no email, so two-step sign-in cannot be set up/);
    expect(within(detail).queryByRole("button", { name: "Suspend" })).toBeNull();
    await user.click(within(detail).getByRole("button", { name: "Remove" }));
    const confirm = (await screen.findAllByRole("dialog")).at(-1)!;
    await user.type(within(confirm).getByLabelText(/Reason for this action/), "role ended");
    await user.click(within(confirm).getByRole("button", { name: "Remove role" }));
    await waitFor(() => expect(calls("staff_remove")).toHaveLength(1));
    expect(calls("staff_remove")[0]).toMatchObject({
      p_membership_id: null,
      p_legacy_id: 7,
      p_expected_version: null,
      p_reason: "role ended",
    });
  });

  it("shows the role matrix with each permission in plain words and its key underneath", async () => {
    const user = userEvent.setup();
    serve(baseHandlers);
    renderApp("/admin-users");
    await user.click(await screen.findByRole("tab", { name: "Role and permission matrix" }));
    expect(
      await screen.findByRole("rowheader", { name: /^Prepare commission changes\s*fees\.edit$/ }),
    ).toBeTruthy();
    expect(screen.queryByText(/has not been confirmed by the client/)).toBeNull();
    expect(screen.getByText("2 active")).toBeTruthy();
  });
});
