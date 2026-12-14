import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DigitsInput,
  EmptyState,
  Field,
  Input,
  PaginationNav,
  StatusChip,
  Textarea,
  buttonVariants,
  cn,
  formatDateTime,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  INITIAL_IP_RULES,
  LAUNCH_PERMISSION_KEYS,
  ROLE_DEFINITIONS,
  listStaff,
  roleHasPermission,
  type IpAllowlistRule,
  type RoleCode,
  type StaffMember,
} from "./mock";

const LOCALE = "en" as const;
const SECTIONS = ["staff", "matrix", "ip_allowlist"] as const;
type Section = (typeof SECTIONS)[number];
const PAGE_SIZE = 5;

function SectionHeading({ children }: { children: ReactNode }) {
  return <h2 className="text-base font-semibold">{children}</h2>;
}

function pillClass(active: boolean) {
  return cn(
    "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
  );
}

/** The mandatory-reason confirmation shared with every other desk's `ConfirmActionDialog`
 * (docs/DESIGN.md section 3.7), used here for Suspend / Revoke sessions / Change role. */
function ConfirmActionDialog({
  open,
  title,
  description,
  extra,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  extra?: ReactNode;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("adminAdminUsers");
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
          setReason("");
          setShowError(false);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {extra}
        <Field
          label={t("reasonLabel")}
          hint={t("reasonHint")}
          error={showError ? t("reasonRequired") : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setShowError(false);
              }}
            />
          )}
        </Field>
        <p className="text-sm text-muted-foreground">{t("makerCheckerNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              const trimmed = reason.trim();
              if (trimmed === "") {
                e.preventDefault();
                setShowError(true);
                return;
              }
              onConfirm(trimmed);
              setReason("");
              setShowError(false);
            }}
          >
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** DESIGN.md section 3.7: a typed confirmation for a dangerous action on top of the usual
 * mandatory reason. The user must type `confirmPhrase` exactly before Confirm is accepted. */
function TypedConfirmActionDialog({
  open,
  title,
  description,
  confirmPhrase,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmPhrase: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("adminAdminUsers");
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [showTypedError, setShowTypedError] = useState(false);
  const [showReasonError, setShowReasonError] = useState(false);

  const reset = () => {
    setTyped("");
    setReason("");
    setShowTypedError(false);
    setShowReasonError(false);
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
          reset();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <Field
          label={t("typedConfirmLabel", { phrase: confirmPhrase })}
          error={showTypedError ? t("typedConfirmRequired", { phrase: confirmPhrase }) : undefined}
          required
        >
          {(c) => (
            <Input
              {...c}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setShowTypedError(false);
              }}
            />
          )}
        </Field>
        <Field
          label={t("reasonLabel")}
          hint={t("reasonHint")}
          error={showReasonError ? t("reasonRequired") : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setShowReasonError(false);
              }}
            />
          )}
        </Field>
        <p className="text-sm text-muted-foreground">{t("makerCheckerNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              const typedTrimmed = typed.trim();
              const reasonTrimmed = reason.trim();
              let blocked = false;
              if (typedTrimmed !== confirmPhrase) {
                setShowTypedError(true);
                blocked = true;
              }
              if (reasonTrimmed === "") {
                setShowReasonError(true);
                blocked = true;
              }
              if (blocked) return;
              onConfirm(reasonTrimmed);
              reset();
            }}
          >
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type StaffDialogKind = "suspend" | "revoke_sessions" | "change_role";

function InviteAdminForm({
  onClose,
  onInvite,
}: {
  onClose: () => void;
  onInvite: (member: StaffMember) => void;
}) {
  const t = useTranslations("adminAdminUsers");
  const [name, setName] = useState("");
  const [phoneDigits, setPhoneDigits] = useState("");
  const [roleCode, setRoleCode] = useState<RoleCode>(ROLE_DEFINITIONS[1]!.code);
  const [showError, setShowError] = useState(false);

  const canSubmit = name.trim() !== "" && phoneDigits.length === 10;

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit) {
          setShowError(true);
          return;
        }
        onInvite({
          id: crypto.randomUUID(),
          name: name.trim(),
          maskedPhone: `+91 ******${phoneDigits.slice(-4)}`,
          roleCode,
          status: "invited",
          aal2Enrolled: false,
          lastSeenAt: null,
        });
        onClose();
      }}
    >
      <Field
        label={t("invite.nameLabel")}
        error={showError && name.trim() === "" ? t("invite.nameRequired") : undefined}
        required
      >
        {(c) => (
          <Input
            {...c}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setShowError(false);
            }}
          />
        )}
      </Field>
      <Field
        label={t("invite.phoneLabel")}
        hint={t("invite.phoneHint")}
        error={showError && phoneDigits.length !== 10 ? t("invite.phoneRequired") : undefined}
        required
      >
        {(c) => (
          <DigitsInput
            {...c}
            value={phoneDigits}
            onValueChange={(v) => {
              setPhoneDigits(v);
              setShowError(false);
            }}
            maxDigits={10}
          />
        )}
      </Field>
      <Field label={t("invite.roleLabel")}>
        {(c) => (
          <select
            {...c}
            value={roleCode}
            onChange={(e) => setRoleCode(e.target.value as RoleCode)}
            className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
          >
            {ROLE_DEFINITIONS.map((r) => (
              <option key={r.code} value={r.code}>
                {t(`role.${r.code}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <DialogFooter>
        <Button type="submit">{t("invite.submit")}</Button>
      </DialogFooter>
    </form>
  );
}

function StaffSection() {
  const t = useTranslations("adminAdminUsers");
  const [staff, setStaff] = useState<StaffMember[]>(() => listStaff());
  const [inviteOpen, setInviteOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [actionTarget, setActionTarget] = useState<{
    id: string;
    kind: StaffDialogKind;
  } | null>(null);
  const [nextRole, setNextRole] = useState<RoleCode>(ROLE_DEFINITIONS[1]!.code);

  const offset = (page - 1) * PAGE_SIZE;
  const pageItems = staff.slice(offset, offset + PAGE_SIZE);
  const hasPrev = page > 1;
  const hasNext = offset + pageItems.length < staff.length;
  const btn = (off: boolean) =>
    cn(
      buttonVariants({ variant: "outline", size: "sm" }),
      "min-h-11 md:min-h-9",
      off && "invisible",
    );

  const target = staff.find((s) => s.id === actionTarget?.id) ?? null;

  const applyAction = (reason: string) => {
    if (!actionTarget) return;
    const { id, kind } = actionTarget;
    if (kind === "suspend") {
      setStaff((prev) => prev.map((s) => (s.id === id ? { ...s, status: "suspended" } : s)));
    } else if (kind === "change_role") {
      setStaff((prev) => prev.map((s) => (s.id === id ? { ...s, roleCode: nextRole } : s)));
    }
    void reason; // recorded server-side later; mock has nowhere durable to keep it yet
    setActionTarget(null);
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading>{t("staff.heading")}</SectionHeading>
        <Button variant="outline" onClick={() => setInviteOpen(true)}>
          {t("staff.inviteAdmin")}
        </Button>
      </div>
      {pageItems.length === 0 ? (
        <EmptyState title={t("staff.empty")} hint={t("staff.emptyHint")} />
      ) : (
        <>
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <caption className="sr-only">{t("staff.tableLabel")}</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("staff.columns.name")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("staff.columns.role")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("staff.columns.status")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("staff.columns.aal2")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("staff.columns.lastSeen")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("staff.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((s) => (
                  <tr key={s.id} className="border-b border-border last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {s.name}
                      <p className="font-normal text-muted-foreground tabular-nums">
                        {s.maskedPhone}
                      </p>
                    </th>
                    <td className="px-3 py-2">{t(`role.${s.roleCode}`)}</td>
                    <td className="px-3 py-2">
                      <StatusChip
                        machine="staff_membership"
                        status={s.status}
                        label={t(`staffStatus.${s.status}`)}
                      />
                    </td>
                    <td className="px-3 py-2">
                      {s.aal2Enrolled ? t("staff.aal2Yes") : t("staff.aal2No")}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {s.lastSeenAt ? formatDateTime(s.lastSeenAt, LOCALE) : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={s.status === "suspended" || s.status === "removed"}
                          onClick={() => setActionTarget({ id: s.id, kind: "suspend" })}
                        >
                          {t("staff.actions.suspend")}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setActionTarget({ id: s.id, kind: "revoke_sessions" })}
                        >
                          {t("staff.actions.revokeSessions")}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setNextRole(s.roleCode);
                            setActionTarget({ id: s.id, kind: "change_role" });
                          }}
                        >
                          {t("staff.actions.changeRole")}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <ul className="space-y-2 md:hidden">
            {pageItems.map((s) => (
              <li key={s.id}>
                <Card className="space-y-2 p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{s.name}</p>
                      <p className="text-muted-foreground tabular-nums">{s.maskedPhone}</p>
                    </div>
                    <StatusChip
                      machine="staff_membership"
                      status={s.status}
                      label={t(`staffStatus.${s.status}`)}
                    />
                  </div>
                  <p>{t(`role.${s.roleCode}`)}</p>
                  <p className="text-muted-foreground">
                    {s.aal2Enrolled ? t("staff.aal2Yes") : t("staff.aal2No")} ·{" "}
                    {s.lastSeenAt ? formatDateTime(s.lastSeenAt, LOCALE) : "—"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={s.status === "suspended" || s.status === "removed"}
                      onClick={() => setActionTarget({ id: s.id, kind: "suspend" })}
                    >
                      {t("staff.actions.suspend")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setActionTarget({ id: s.id, kind: "revoke_sessions" })}
                    >
                      {t("staff.actions.revokeSessions")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setNextRole(s.roleCode);
                        setActionTarget({ id: s.id, kind: "change_role" });
                      }}
                    >
                      {t("staff.actions.changeRole")}
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          <PaginationNav
            label={t("pager.label")}
            prev={{ href: "#", label: t("pager.previous") }}
            next={{ href: "#", label: t("pager.next") }}
            status={t("showing", { shown: offset + pageItems.length, total: staff.length })}
            renderLink={({ side }) =>
              side === "prev" ? (
                <button
                  type="button"
                  className={btn(!hasPrev)}
                  disabled={!hasPrev}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t("pager.previous")}
                </button>
              ) : (
                <button
                  type="button"
                  className={btn(!hasNext)}
                  disabled={!hasNext}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t("pager.next")}
                </button>
              )
            }
          />
        </>
      )}

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("invite.dialogTitle")}</DialogTitle>
          </DialogHeader>
          <InviteAdminForm
            onClose={() => setInviteOpen(false)}
            onInvite={(member) => setStaff((prev) => [member, ...prev])}
          />
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog
        open={actionTarget?.kind === "suspend"}
        title={t("staff.suspendConfirmTitle")}
        description={target ? t("staff.suspendConfirmBody", { name: target.name }) : undefined}
        onCancel={() => setActionTarget(null)}
        onConfirm={applyAction}
      />
      <ConfirmActionDialog
        open={actionTarget?.kind === "revoke_sessions"}
        title={t("staff.revokeConfirmTitle")}
        description={target ? t("staff.revokeConfirmBody", { name: target.name }) : undefined}
        onCancel={() => setActionTarget(null)}
        onConfirm={applyAction}
      />
      <ConfirmActionDialog
        open={actionTarget?.kind === "change_role"}
        title={t("staff.changeRoleConfirmTitle")}
        description={target ? t("staff.changeRoleConfirmBody", { name: target.name }) : undefined}
        extra={
          <Field label={t("staff.changeRoleLabel")}>
            {(c) => (
              <select
                {...c}
                value={nextRole}
                onChange={(e) => setNextRole(e.target.value as RoleCode)}
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
              >
                {ROLE_DEFINITIONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {t(`role.${r.code}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        }
        onCancel={() => setActionTarget(null)}
        onConfirm={applyAction}
      />
    </section>
  );
}

function MatrixSection() {
  const t = useTranslations("adminAdminUsers");
  return (
    <section className="space-y-3">
      <SectionHeading>{t("matrix.heading")}</SectionHeading>
      <p className="text-sm text-muted-foreground">{t("matrix.intro")}</p>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("matrix.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("matrix.columns.permission")}
              </th>
              {ROLE_DEFINITIONS.map((r) => (
                <th key={r.code} scope="col" className="px-2 py-2 text-center font-medium">
                  {t(`role.${r.code}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {LAUNCH_PERMISSION_KEYS.map((key) => (
              <tr key={key} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {key}
                </th>
                {ROLE_DEFINITIONS.map((r) => (
                  <td key={r.code} className="px-2 py-2 text-center">
                    {roleHasPermission(r, key) ? (
                      <span aria-label={t("matrix.granted")}>✓</span>
                    ) : (
                      <span aria-hidden="true" className="text-muted-foreground">
                        —
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {LAUNCH_PERMISSION_KEYS.map((key) => (
          <li key={key}>
            <Card className="space-y-1 p-3 text-sm">
              <p className="font-medium">{key}</p>
              <p className="text-muted-foreground">
                {ROLE_DEFINITIONS.filter((r) => roleHasPermission(r, key))
                  .map((r) => t(`role.${r.code}`))
                  .join(", ")}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddIpRuleForm({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (rule: IpAllowlistRule) => void;
}) {
  const t = useTranslations("adminAdminUsers");
  const [cidr, setCidr] = useState("");
  const [label, setLabel] = useState("");
  const [showError, setShowError] = useState(false);

  const canSubmit = cidr.trim() !== "" && label.trim() !== "";

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit) {
          setShowError(true);
          return;
        }
        onAdd({
          id: crypto.randomUUID(),
          cidr: cidr.trim(),
          label: label.trim(),
          addedBy: "You (Admin)",
          addedAt: new Date().toISOString(),
        });
        onClose();
      }}
    >
      <Field
        label={t("ip.cidrLabel")}
        hint={t("ip.cidrHint")}
        error={showError && cidr.trim() === "" ? t("ip.cidrRequired") : undefined}
        required
      >
        {(c) => (
          <Input
            {...c}
            value={cidr}
            onChange={(e) => {
              setCidr(e.target.value);
              setShowError(false);
            }}
          />
        )}
      </Field>
      <Field
        label={t("ip.labelLabel")}
        error={showError && label.trim() === "" ? t("ip.labelRequired") : undefined}
        required
      >
        {(c) => (
          <Input
            {...c}
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              setShowError(false);
            }}
          />
        )}
      </Field>
      <DialogFooter>
        <Button type="submit">{t("ip.addSubmit")}</Button>
      </DialogFooter>
    </form>
  );
}

function IpAllowlistSection() {
  const t = useTranslations("adminAdminUsers");
  const [rules, setRules] = useState<IpAllowlistRule[]>(() => structuredClone(INITIAL_IP_RULES));
  const [addOpen, setAddOpen] = useState(false);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const target = rules.find((r) => r.id === removeId) ?? null;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading>{t("ip.heading")}</SectionHeading>
        <Button variant="outline" onClick={() => setAddOpen(true)}>
          {t("ip.addRule")}
        </Button>
      </div>
      {rules.length === 0 ? (
        <EmptyState title={t("ip.empty")} hint={t("ip.emptyHint")} />
      ) : (
        <>
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <caption className="sr-only">{t("ip.tableLabel")}</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("ip.columns.cidr")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("ip.columns.label")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("ip.columns.addedBy")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("ip.columns.addedAt")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("ip.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                      {r.cidr}
                    </th>
                    <td className="px-3 py-2">{r.label}</td>
                    <td className="px-3 py-2">{r.addedBy}</td>
                    <td className="px-3 py-2 tabular-nums">{formatDateTime(r.addedAt, LOCALE)}</td>
                    <td className="px-3 py-2">
                      <Button variant="outline" size="sm" onClick={() => setRemoveId(r.id)}>
                        {t("ip.removeRule")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <ul className="space-y-2 md:hidden">
            {rules.map((r) => (
              <li key={r.id}>
                <Card className="space-y-1 p-3 text-sm">
                  <p className="font-medium tabular-nums">{r.cidr}</p>
                  <p>{r.label}</p>
                  <p className="text-muted-foreground tabular-nums">
                    {r.addedBy} · {formatDateTime(r.addedAt, LOCALE)}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => setRemoveId(r.id)}>
                    {t("ip.removeRule")}
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("ip.addDialogTitle")}</DialogTitle>
          </DialogHeader>
          <AddIpRuleForm
            onClose={() => setAddOpen(false)}
            onAdd={(rule) => setRules((prev) => [rule, ...prev])}
          />
        </DialogContent>
      </Dialog>

      <TypedConfirmActionDialog
        open={target !== null}
        title={t("ip.removeConfirmTitle")}
        description={target ? t("ip.removeConfirmBody", { cidr: target.cidr }) : undefined}
        confirmPhrase={target?.cidr ?? ""}
        onCancel={() => setRemoveId(null)}
        onConfirm={() => {
          setRules((prev) => prev.filter((r) => r.id !== removeId));
          setRemoveId(null);
        }}
      />
    </section>
  );
}

export function AdminUsersView() {
  const t = useTranslations("adminAdminUsers");
  const [section, setSection] = useState<Section>("staff");

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label={t("sectionTabsLabel")} className="flex flex-wrap gap-2">
        {SECTIONS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={section === s}
            onClick={() => setSection(s)}
            className={pillClass(section === s)}
          >
            {t(`sectionTabs.${s}`)}
          </button>
        ))}
      </div>
      {section === "staff" ? <StaffSection /> : null}
      {section === "matrix" ? <MatrixSection /> : null}
      {section === "ip_allowlist" ? <IpAllowlistSection /> : null}
    </div>
  );
}
