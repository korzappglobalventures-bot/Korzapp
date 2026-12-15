import { supabase } from "../../lib/supabase";
import { CUSTOMERS_PAGE_SIZE, type CustomersSearch } from "./filters";
import {
  customerDetailSchema,
  customersPageSchema,
  type CustomerDetail,
  type CustomersCursor,
  type CustomersPage,
} from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "not_found", "rate_limited", ...) and the reason in `detail`. */
export class CustomersApiError extends Error {
  readonly detail: string | undefined;
  constructor(message: string, detail?: string | undefined) {
    super(message);
    this.detail = detail;
  }
}

const fail = (error: { message: string; details?: string | null }) =>
  new CustomersApiError(error.message, error.details ?? undefined);

/** A phone, order, ticket or grievance number search writes an audit row and counts against an hourly limit (0127). */
export async function fetchCustomers(
  search: CustomersSearch,
  after: CustomersCursor | null,
): Promise<CustomersPage> {
  const { data, error } = await supabase.schema("api").rpc("admin_customers_list", {
    p_q: search.q ?? null,
    p_status: search.status ?? null,
    p_sort: search.sort ?? "newest",
    p_limit: CUSTOMERS_PAGE_SIZE,
    p_after: after,
  });
  if (error) throw fail(error);
  return customersPageSchema.parse(data);
}

/** Opening the detail writes an audit row. */
export async function fetchCustomerDetail(customerId: string): Promise<CustomerDetail> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("admin_customer_detail", { p_customer_id: customerId });
  if (error) throw fail(error);
  return customerDetailSchema.parse(data);
}
