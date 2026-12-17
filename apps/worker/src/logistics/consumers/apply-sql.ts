// One statement for "apply this partner event": a return pickup (migration 0194) when the partner id belongs to one, else the forward booking (0172).
// Same eight parameters either way, so the webhook consumer, the poller and the simulator all share it and a fake pool in a test sees one query per event.
export const APPLY_EVENT_SQL = `select case when logistics.return_pickup_owns($1, $3)
  then logistics.apply_return_pickup_event($1, $2, $3, $4, $5::timestamptz, $6::jsonb, $7::jsonb)
  else logistics.apply_provider_event($1, $2, $3, $4, $5::timestamptz, $6::jsonb, $7::jsonb) end as r`;
