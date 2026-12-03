# Incident: 2026-12-02 17-50-41

## Summary

Between 17:50:41 UTC and 21:03:20 UTC on 2026-12-02 (10:50:41 AM – 2:03:20 PM MST), 100% of pizza order requests on https://pizza-service.smhulme.click failed with HTTP 500 errors. The incident was caused by an intentional chaos event injected by the upstream JWT Pizza Factory (https://pizza-factory.cs329.click/api/order), which began rejecting all order fulfillment requests with HTTP 500 `{"message":"chaos monkey"}` and a support remediation link.

The failure was automatically detected within 49 seconds by Grafana Cloud alerting (Pizza Creation Failures and High Error Log Rate), which transitioned to Firing at 17:52:30 UTC and sent email notifications. This SEV-1 incident lasted 3 hours and 12 minutes and resulted in 267 failed pizza orders before the on-call engineer diagnosed the root cause in Grafana Loki logs and resolved the upstream factory issue via the provided `reportUrl`.

## Detection

This incident was automatically detected by two Grafana Cloud alert rules in GrafanaCloud > jwt-pizza:

- **Pizza Creation Failures** (`increase(pizza_failures_total{source="jwt-pizza-service"}[3m]) > 1.5`) entered Pending at 17:51:30 UTC and Alerting (Firing) at 17:52:30 UTC.
- **High Error Log Rate** (`sum(count_over_time({component="jwt-pizza-service", level="error", type=~"http|factory"}[2m])) > 3`) entered Pending at 17:51:30 UTC and Alerting (Firing) at 17:52:30 UTC.

Both alerts routed to the JWT Pizza Email contact point (smhulme101@gmail.com). Although time-to-detection was under 2 minutes, time-to-acknowledgment was ~3 hours because notifications were delivered via email only rather than mobile push or SMS.

**How to cut response time in half:** Configure Grafana OnCall / IRM with mobile push notifications and SMS escalation after 5 minutes unacknowledged so critical alerts immediately reach the on-call engineer even when away from email.

## Impact

For 3 hours and 12 minutes between 17:50:41 UTC and 21:03:20 UTC on 2026-12-02, diners were unable to complete pizza purchases on JWT Pizza.

- **Affected functionality**: `POST /api/order` (100% of pizza orders failed with HTTP 500).
- **Total failed orders**: 267 pizza creation failures recorded in Grafana Loki and Prometheus.
- **Unaffected functionality**: Frontend availability (https://pizza.smhulme.click), menu browsing (`GET /api/order/menu`), and user authentication (`PUT/DELETE /api/auth`) remained 100% operational, and host CPU (0–2%) and memory (~68%) stayed within normal bounds.

## Timeline

All times are UTC.

- _17:28:18_ – Baseline traffic simulation (`generatePizzaTraffic.ps1`) started against https://pizza-service.smhulme.click.
- _17:30:30_ – Initial alert rules fired on baseline simulated traffic (invalid unknown@jwt.com 404s and the intentional 22-pizza "hungry diner" 503).
- _17:34:04_ – Alert rules tuned to eliminate baseline false positives (High Error Log Rate filtered to `type=~"http|factory"`; Pizza Creation Failures threshold raised to > 1.5; High Pizza Creation Latency raised to > 10000ms).
- _17:48:46_ – High Pizza Creation Latency threshold raised to > 15000ms after a 22-pizza order took 10.7s.
- _17:50:41_ – **Incident begins**: First HTTP 500 `{"message":"chaos monkey"}` error returned by https://pizza-factory.cs329.click/api/order.
- _17:51:30_ – Pizza Creation Failures and High Error Log Rate alerts transition Normal → Pending.
- _17:52:30_ – Both alerts transition Pending → Alerting (Firing) and send notifications to smhulme101@gmail.com.
- _20:58:46_ – On-call engineer inspects the Grafana Pizza Dashboard, sees continuous red failure bars on Pizza Creation Failures and Log Events by Type & Level (265+ factory/http errors), and queries Loki logs.
- _20:59:03_ – Engineer identifies the 500 chaos monkey factory response and extracts `reportUrl`: https://pizza-factory.cs329.click/api/support/62eb585b16b34d62bd4466278f0fda01/report/bdlbpjvd.
- _21:03:02_ – Final 500 chaos monkey error logged.
- _21:03:20_ – **Incident resolved**: Engineer navigates to `reportUrl` and receives `{"message":"Problem resolved. Pizza is back on the menu!"}`.

## Response

After reviewing the Grafana Pizza Dashboard at 20:58 UTC, the on-call engineer (smhulme) immediately correlated the spike on Pizza Creation Failures (Panel 12) and Log Events by Type & Level (Panel 10) with the raw `factory` error logs in Grafana Loki. Because `logger.factoryLogger` logged the full upstream response body (including `reportUrl`), root cause diagnosis took less than 1 minute. The only obstacle was the ~3-hour delay between the email alert firing and the engineer checking the dashboard.

## Root cause

The upstream JWT Pizza Factory service entered a chaos fault state at 17:50:41 UTC, returning HTTP 500 `{"message":"chaos monkey"}` for every `POST /api/order` fulfillment request. No defects or regressions existed in the JWT Pizza frontend or backend code.

## Resolution

The service was restored at 21:03:20 UTC without any code changes or redeployments by opening the vendor remediation URL logged from the Pizza Factory error response (https://pizza-factory.cs329.click/api/support/62eb585b16b34d62bd4466278f0fda01/report/bdlbpjvd), which returned `{"message":"Problem resolved. Pizza is back on the menu!"}`. Subsequent pizza orders resumed returning HTTP 200, and both firing Grafana alerts automatically resolved back to Normal.

## Alerting Changes Made

Both Pizza Creation Failures and High Error Log Rate successfully caught the chaos incident within 2 minutes. Prior to the incident, the following alert rule improvements were made to eliminate alert fatigue from simulated baseline traffic while preserving fast chaos detection:

1. **High Error Log Rate**: Updated the LogQL query to `{component="jwt-pizza-service", level="error", type=~"http|factory"}` (excluding `unhandledError` 404s from simulated invalid logins) with `queryType: instant` over a 2-minute window (> 3).
2. **Pizza Creation Failures**: Adjusted the threshold to `increase(pizza_failures_total{source="jwt-pizza-service"}[3m]) > 1.5` so a single intentional 22-pizza failure every 5 minutes does not trigger false alarms while sustained factory failures fire immediately.
3. **High Pizza Creation Latency**: Raised the threshold from 3000ms to 15000ms so periodic 22-pizza orders (~10.7s) do not trigger false alarms.

## Prevention

This class of incident occurs whenever an external dependency (the Pizza Factory) experiences an outage or returns actionable error payloads. Maintaining structured logging of upstream responses (`logger.factoryLogger`) and tuned, low-noise alerts ensures rapid diagnosis, while adding push/SMS escalation prevents email-only notification delays.

## Action items

1. Configure Grafana OnCall / IRM mobile push and SMS escalation for GrafanaCloud > jwt-pizza critical alerts to cut time-to-acknowledgment from hours to under 5 minutes (Owner: smhulme, Due: 2026-12-09).
2. Add a direct Loki log link or `reportUrl` extraction hint to the Pizza Creation Failures alert annotation summary so the responder can jump straight to factory error logs from the notification (Owner: smhulme, Due: 2026-12-09).
3. Periodically exercise the incident response playbook using the admin-only `/api/order/chaos/:state` endpoint to verify end-to-end alerting and notification delivery (Owner: smhulme, Ongoing).
