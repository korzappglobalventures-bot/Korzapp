import { Alert, Card, Skeleton } from "@korza/ui";
import { useTranslations } from "use-intl";
import { SectionHeading, useStaffText } from "./common";
import { useRoles } from "./hooks";

/** The platform roles and permission keys exactly as the database holds them. Read only: the mapping is a draft the client has not signed off. */
export function MatrixSection() {
  const t = useTranslations("adminAdminUsers");
  const text = useStaffText();
  const roles = useRoles();
  if (roles.isPending) return <Skeleton className="h-40 w-full" />;
  if (roles.isError) return <Alert variant="error">{text.error(roles.error)}</Alert>;
  const { roles: list, permission_keys: keys, draft } = roles.data;
  return (
    <section className="space-y-3">
      <SectionHeading>{t("matrix.heading")}</SectionHeading>
      <p className="text-sm text-muted-foreground">{t("matrix.intro")}</p>
      {draft ? <Alert variant="info">{t("matrix.draft")}</Alert> : null}
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("matrix.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("matrix.columns.permission")}
              </th>
              {list.map((r) => (
                <th key={r.code} scope="col" className="px-2 py-2 text-center font-medium">
                  {text.role(r.code)}
                  <span className="block text-xs font-normal">
                    {t("matrix.holders", { n: r.holders })}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {key}
                </th>
                {list.map((r) => (
                  <td key={r.code} className="px-2 py-2 text-center">
                    {r.permissions.includes(key) ? (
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
        {keys.map((key) => (
          <li key={key}>
            <Card className="space-y-1 p-3 text-sm">
              <p className="font-medium">{key}</p>
              <p className="text-muted-foreground">
                {list
                  .filter((r) => r.permissions.includes(key))
                  .map((r) => text.role(r.code))
                  .join(", ")}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
