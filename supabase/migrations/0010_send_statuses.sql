-- Milestone 4, part 1: new status values. They live alone in this file because Postgres cannot use a new
-- enum value in the same transaction that creates it (same reason as 0005, see D-028). Run 0010 BEFORE 0011.
--
-- Q2 (F1): every recipient row must sit in exactly one status so the numbers always add up to Y.
--   skipped   = not sent because the person unsubscribed, was deleted or was suppressed after the campaign was queued
--   rejected  = refused by the provider (SES) before sending
--   cancelled = never sent because the campaign was cancelled
-- Campaigns can be paused (and resumed).
alter type public.recipient_status add value if not exists 'skipped';
alter type public.recipient_status add value if not exists 'rejected';
alter type public.recipient_status add value if not exists 'cancelled';
alter type public.campaign_status add value if not exists 'paused';
