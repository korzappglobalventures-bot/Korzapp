-- 0221_credit_note_view (DBSCHEMA C-224). Wave 3, lane 3A item 2: the customer's read of the credit note that a refunded return produced.
-- Source: docs/03-PRD.md 4.1 (returns and refunds, documents), 0013 (tax.credit_note), 0132 / 0143 / 0162 (the zero-tax credit note written when a return refund is
-- issued), 0059 (api.get_my_order_invoices, the invoice view this mirrors).
--
-- api.get_my_return_credit_note(p_id) -> {return_id, short_code, order_no, tax_mode, credit_note}
--   credit_note is null until the return has a refund with a credit note. When present:
--     {number, reason, fy, issued_at, invoice_number, invoice_issued_at, seller_legal_name, seller_tax_id, place_of_supply_state, bill_to{name,city,state_code,pincode},
--      taxable_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, lines[{title, qty, refund_paise}]}
--   Reachable only by the customer of the return (anyone else: not_found, the same answer as an unknown id). Read only; no write, no audit row.
--   tax_mode is the constant 'placeholder_no_gst': every tax component of a credit note is 0 today and GST on it stays [VERIFY - CA]; the page says so.
--   bill_to is the invoice's customer snapshot (name, city, state, pincode); the street is not repeated here.
-- Errors (P0001): not_authenticated, invalid_input (null id), not_found.
set lock_timeout = '5s';

create function api.get_my_return_credit_note(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  r     returns.return_request%rowtype;
  cn    tax.credit_note%rowtype;
  inv   tax.invoice%rowtype;
  v_no  text;
  v_cn  jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request q where q.id = p_id and q.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select o.order_no into v_no from oms."order" o where o.id = r.order_id;

  if r.refund_id is not null then
    select * into cn from tax.credit_note c where c.refund_id = r.refund_id order by c.issued_at limit 1;
  end if;
  if cn.id is not null then
    select * into inv from tax.invoice i where i.id = cn.invoice_id;
    v_cn := jsonb_build_object(
      'number', cn.number, 'reason', cn.reason, 'fy', cn.fy, 'issued_at', cn.issued_at,
      'invoice_number', inv.number, 'invoice_issued_at', inv.issued_at,
      'seller_legal_name', (select min(i.seller_legal_name) from returns.return_line l join oms.order_item i on i.id = l.order_item_id where l.return_id = r.id),
      'seller_tax_id', cn.issuer_id, 'place_of_supply_state', inv.place_of_supply_state,
      'bill_to', jsonb_build_object('name', inv.customer_snapshot ->> 'name', 'city', inv.customer_snapshot ->> 'city',
                                    'state_code', inv.customer_snapshot ->> 'state_code', 'pincode', inv.customer_snapshot ->> 'pincode'),
      'taxable_paise', cn.taxable_paise, 'cgst_paise', cn.cgst_paise, 'sgst_paise', cn.sgst_paise, 'igst_paise', cn.igst_paise,
      'round_off_paise', cn.round_off_paise, 'total_paise', cn.total_paise,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('title', i.title_snapshot, 'qty', l.qty, 'refund_paise', l.line_refund_paise)
                                          order by i.line_no), '[]'::jsonb)
                  from returns.return_line l join oms.order_item i on i.id = l.order_item_id where l.return_id = r.id));
  end if;
  return jsonb_build_object('return_id', r.id, 'short_code', returns.short_code(r.id), 'order_no', v_no,
                            'tax_mode', 'placeholder_no_gst', 'credit_note', v_cn);
end $$;

revoke all on function api.get_my_return_credit_note(uuid) from public, anon, service_role;
grant execute on function api.get_my_return_credit_note(uuid) to authenticated;
