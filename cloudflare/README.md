# Biathlon notifier on Cloudflare

The Worker checks the IBU World Cup calendar for season 2026/27 every minute during the configured months. D1 stores notification claims. The Worker has no public HTTP endpoint.

Use the Cloudflare CLI (`cf`) and Node.js. Initialize the account's `workers.dev` subdomain once to allow cron triggers.

1. Create a D1 database and run the statements in `schema.sql`.
2. Set `BIATHLON_D1_ID` to the database ID, run `node build.mjs`, and deploy with `cf deploy --prebuilt --no-provision`.
3. Check Workers Logs for successful dry runs. Add `BOT_TOKEN` and `CHAT_ID` as Worker secrets.
4. Switch senders outside race hours. Disable the GitHub workflow's scheduled sending before enabling the Worker to avoid duplicate messages. A same-day cutover requires copying that day's existing notification claims from GitHub tags into D1.
5. To enable sending, set `SEND_ENABLED=true` as a Worker variable. If needed, revert this variable before re-enabling GitHub Actions.

Cloudflare cron can be delayed. Reminders are valid for one minute after the ten-minute mark. D1 claims are recorded before sending to avoid duplicate Telegram messages after an ambiguous error, so a failed delivery can be missed.
