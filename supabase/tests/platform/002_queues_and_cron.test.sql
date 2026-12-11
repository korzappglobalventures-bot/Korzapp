-- pgTAP: pgmq lanes, DLQs and scheduled jobs (migration 0003).
-- docs/DBSCHEMA.md section 4.3: eight lanes plus a dead-letter queue each; sweepers run via pg_cron.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- queues ----------
select is(
  (select count(*)::int from pgmq.list_queues()
    where queue_name = any (array['payments','orders','delivery','notify','index','ai','settlement','recon',
                                  'payments_dlq','orders_dlq','delivery_dlq','notify_dlq',
                                  'index_dlq','ai_dlq','settlement_dlq','recon_dlq'])),
  16, 'all 8 lanes and their 8 dead-letter queues exist');

select lives_ok($$select pgmq.send('orders', '{"probe":true}'::jsonb)$$, 'a message can be enqueued on the orders lane');
-- The lane may already hold real order events (the relay forwards them; the dev database has some), so read a batch
-- and look for the probe instead of assuming it is the oldest message. The read is rolled back with the test.
select is((select count(*)::int from pgmq.read('orders', 30, 1000) m where m.message ->> 'probe' = 'true'), 1, 'the message can be read back');

-- ---------- scheduled jobs ----------
select is(
  (select count(*)::int from cron.job
    where jobname = any (array['sweep-idempotency-keys', 'outbox-retention-check',
                               'partman-run-maintenance', 'cron-job-run-details-purge'])),
  4, 'all four maintenance jobs are scheduled');

-- ---------- idempotency sweeper deletes keys older than 7 days and keeps recent ones ----------
insert into platform.idempotency_key (scope, key, request_hash, created_at)
values ('t:old', 'k1', '\x00', now() - interval '8 days'),
       ('t:new', 'k2', '\x00', now());

select lives_ok($$select platform.sweep_idempotency_keys()$$, 'the idempotency sweeper runs');
select is((select count(*)::int from platform.idempotency_key where scope = 't:old'), 0, 'a key older than 7 days is swept');
select is((select count(*)::int from platform.idempotency_key where scope = 't:new'), 1, 'a recent key is kept');

-- ---------- retention check is non-destructive until the partition-drop call is verified ----------
select lives_ok($$select platform.sweep_outbox_partitions()$$, 'the outbox retention check runs without error');

select * from finish();
rollback;
