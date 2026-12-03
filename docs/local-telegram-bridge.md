# Local Telegram bridge

The optional bridge is designed for a dedicated DeepSeek Harness profile. With no bridge environment variables, the standard IM channels behave as usual. Configure the Telegram account in the profile before starting the bridge. Host permissions, mounted presets and tool restrictions remain the responsibility of that profile.

Set these environment variables for the host process.

| Variable | Value |
| --- | --- |
| `DSH_GATEWAY_BRIDGE_URL` | Loopback HTTP address of the local service, optionally with a base path |
| `DSH_GATEWAY_BRIDGE_TOKEN_FILE` | Regular token file owned by the host process user, with mode `0600` |
| `DSH_GATEWAY_TELEGRAM_ACCOUNT_ID` | The Telegram channel account key, such as `telegram` |
| `DSH_GATEWAY_TELEGRAM_USER_ID` | Numeric Telegram user ID. The private chat and sender must both match. |
| `DSH_GATEWAY_AGENT_PRESET` | The dedicated account's preset ID |

In bridge mode the plugin starts only that account, disables its management API, and routes private text and bot-originated button callbacks through the bridge. The ordinary IM command dispatcher, uploads, file delivery and agent approval buttons are disabled. Configure the dedicated host preset to expose only the intended tools and disable other user-facing entry points.

The service receives JSON POSTs with the token in the `Authorization: Bearer` header.

| Path | Request | Response |
| --- | --- | --- |
| `/route` | `{updateId, chatId, userId, messageId, timestamp, text, callbackData?, callbackId?}` | `{action:"handled"\|"defer", text?}` |
| `/next` | `{}` | `{job:null}` or `{job:{id, chatId, userId, text, timestamp, timezone}}` |
| `/ack` | `{id, status:"submitted"\|"unknown"\|"retry"}` | JSON object on success |
| `/permit` | `{id}` | `{allowed:boolean}` |

Identifiers are strings, timestamps are Unix seconds and the job timezone is an IANA timezone. The bridge must store an update before returning a successful route response and use `updateId` to deduplicate repeated Telegram updates. Keep claimed jobs durable. Only `retry` establishes that the plugin did not hand a job to the agent. An ambiguous or interrupted submission may require manual resolution. Use `/permit` for the current decision on model I/O, including later model calls for an already submitted job.

The agent receives JSON with `localDate`, `receivedAt`, `timezone` and `text`. Its instructions should resolve relative dates against the supplied original message date and treat the text field as the user's message.
