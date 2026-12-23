import { Card, Skeleton } from "@korza/ui";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { SectionHeading, useStaffText } from "./common";
import { useRoles } from "./hooks";

/** The platform roles and what each may do, read only. Each permission reads in plain words with its key small underneath. */
export function MatrixSection() {
  const t = useTranslations("adminAdminUsers");
  const text = useStaffText();
  const roles = useRoles();
  if (roles.isPending) return <Skeleton className="h-96 w-full" />;
  if (roles.isError)
    return (
      <DeskQueryError
        error={roles.error}
        title={t("matrix.loadError")}
        onRetry={() => void roles.refetch()}
        retrying={roles.isFetching}
      />
    );
  const { roles: list, permission_keys: keys } = roles.data;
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
                  {text.permission(key)}
                  <span className="block font-mono text-xs font-normal text-muted-foreground">
                    {key}
                  </span>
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
              <p className="font-medium">
                {text.permission(key)}
                <span className="block font-mono text-xs font-normal text-muted-foreground">
                  {key}
                </span>
              </p>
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
