# Week 3: backend improvements

Live: https://lavenderblush-sardine-764877.hostingersite.com

## 1. Clean up and split the logic

The big `app.mjs` is split into the layers from the README:

- `routes/`: which URL goes to which controller, plus the zod validation
- `controllers/`: read the request, call a service, send the status code
- `services/`: the rules (event full, already registered, stats). No Express and no Sequelize here
- `repositories/`: the only place that uses the Sequelize models
- `models/`, `db/`: tables, connection and demo data
- `config/env.mjs`: the only file that reads `process.env`
- `middleware/`: validation, request logging and the error handler

The validation code was copied in every route, now it is one `validate()` middleware. Services throw an `AppError` and the error handler turns it into the same `{ error: { code, message, details } }` format as before. Express 5 sends errors from async handlers to the error handler by itself, so the controllers don't need try/catch.

The original integration tests were not changed and still pass.

Bugs I found and fixed (each one has a test):

- The capacity check used `count > capacity`, so an event with 2 seats accepted 3 people. Now it is `>=`.
- When 5 people registered at the same moment for the last seat, all 5 got in, and the same email sent 3 times at once was stored 3 times. The code first checks and then saves, and other requests could run in between. Now registrations run one by one (a small queue in `registrationService`), so the check and the save always happen together. This works because the app runs as one process, the same reason the cache can live in memory.
- When a field was missing, the message was technical ("expected string, received undefined"). Now it says "Enter a title", like the other messages.
- `startsAt: null`, `true` or a number was accepted and saved as a date in 1970, because `z.coerce.date()` turns anything into a date. Now `startsAt` must be a string first.
- The capacity could be changed to less than the people already registered (3 people, capacity 1 gave "300%" in the stats). Now that `PATCH` returns `409`.
- A body bigger than 100 kB gave a `500 Something went wrong`. Now it is a `413` with the normal error format.

## 2. Confirmation mail

In `registrationService.register()` the registration is saved first. After that the mail is started without `await`, and `.catch()` only logs a warning if it fails. So if the mail provider is slow or offline, the registration is already stored and the user still gets a `201`.

`mail/mailer.mjs` uses nodemailer when `SMTP_URL` is set. Without it, it uses the slow lab mailer from `api/lab/mail.mjs`, which only writes to the log. That is what the live version uses.

Two cases I only found later while testing:

- A mailer that throws right away (instead of returning a rejected promise) skipped the `.catch()`, so the user got a `500` while the registration was already saved. If they tried again they got "already registered". Now the call is wrapped in `Promise.resolve().then(...)`, so every error ends up in the same `.catch()`.
- A wrong `SMTP_URL` made `nodemailer.createTransport()` throw at startup, so the whole API was down because of the mail settings. Now it logs a warning and uses the lab mailer.

What is not solved: if the server crashes while a mail is being sent, that mail is lost. A queue (RabbitMQ, part 4) would fix that.

## 3. Caching the GET endpoints

`cache/memoryCache.mjs` is a `Map` with an expiry time (30 seconds). The services use it for:

- `GET /api/events`
- `GET /api/events/:id`
- `GET /api/events/:id/registrations`
- `GET /api/stats`

To stay correct after changes, every write (create, update or delete an event, new registration) clears the whole cache before the response is sent. I clear everything because one registration changes the event, the registration list and the stats at the same time, so clearing only one key would leave old data. A 404 or a database error is not cached.

One more case: a GET can still be loading from the database while a registration happens. Its result is then already old, so it should not go into the cache. The cache keeps a version number that goes up on every `clear()`, and it only saves a value when the version did not change during the load.

I used an in-memory cache and not Redis because the app runs as one process, so no extra service is needed. With more servers, Redis would be the next step.

## 4. Online

The app runs on Hostinger as a Node.js app. One Express server serves the API on `/api` and the built Vue app on the other routes, so there is no CORS. Routes like `/stats` fall back to `index.html` so Vue Router works after a refresh.

Problems I had while deploying:

- Hostinger loads the start file with `require()`, which doesn't work with top-level `await`. I moved the startup code into a `start()` function.
- `vite build` failed on the server because a native file of Rolldown was missing (an npm bug with optional dependencies). Now I build the frontend before uploading, and the server only checks that `web/dist` exists (`npm run build:check`).
- The database is stored outside the app folder (`DB_STORAGE`), so a new deploy doesn't delete the data.

## Stack Overflow

- https://stackoverflow.com/questions/51391080/handling-errors-in-express-async-middleware
  How errors from async routes reach the error middleware. I used it to understand why I can throw errors in the services and handle them in one place.
- https://stackoverflow.com/questions/61834275/what-happens-to-the-promise-if-we-dont-await-for-it
  A promise without `await` still runs, but it needs `.catch()`. This is how the confirmation mail is sent in the background.
- https://stackoverflow.com/questions/52327143/serving-vuejs-builds-via-express-js-using-history-mode
  How to serve the Vue build from Express without breaking the `/api` routes.
- https://stackoverflow.com/questions/78067630/error-cannot-find-module-rollup-rollup-linux-x64-gnu-on-docker-container
  Explained why the build failed on the server.

# Week 4: MCP server and live notifications

## 1. MCP server

An AI assistant (Claude Desktop, Claude Code, MCP Inspector...) can connect to `https://<domain>/api/mcp` and use three tools:

| Tool | Question it answers |
|---|---|
| `list_upcoming_events` | "Get me all upcoming events" (soonest first) |
| `list_past_events` | "Get me all past events" (most recent first) |
| `register_for_event` | "Register me with x person at event yyy": `{ event, name, email }`, where `event` is the id or (part of) the title |

How it works:

- MCP is JSON-RPC 2.0. The assistant sends `initialize`, then `tools/list` to see the tools, then `tools/call` to use one.
- I used the "Streamable HTTP" transport without sessions: every request is one POST and the answer is plain JSON. The tools answer right away, so the server never needs to push messages to the AI. That is why `GET /api/mcp` returns `405`, which the spec allows.
- I wrote the JSON-RPC part myself (`controllers/mcpController.mjs`, about 70 lines) instead of adding `@modelcontextprotocol/sdk`. The project rules say no new dependencies without asking, and like this I can explain every line. I tested it with the official SDK client and it connects, lists the tools and calls them without problems.
- `services/assistantService.mjs` uses the same `eventService` and `registrationService` instances as the REST API. So the same rules apply (event full, already registered, one registration at a time), the cache is cleared and the browsers get a toast.
- `mcp/tools.mjs` has the tool list. The `description` is written for the AI, because that is what it reads to choose a tool. The input schema comes from zod (`z.toJSONSchema`), so the validation and the schema the AI sees can't be different.
- Errors: when a tool fails because of the rules (event full, no event found, two events match the title) the answer is a normal result with `isError: true` and the message, so the AI can read it and ask the user. Only protocol mistakes (unknown method or tool) are JSON-RPC errors.
- Looking up an event by title: an exact title wins, otherwise a part of the title. If more than one event matches, the tool asks for the id instead of guessing, because registering someone for the wrong event is worse than one more question.
- "Register me with x person" can mean two people. The tool registers one person and the description tells the AI to call it once per person, so every person gets their own checks (email, seats).

Not done: there is no login on the MCP endpoint, just like the REST API. With authentication (part 6) the AI would get a token and "me" would be the logged in user.

## 2. Toasts for new events and registrations

- The services publish what happened on an event bus (`notifications/eventBus.mjs`, a Node `EventEmitter`): `event.created` and `registration.created`. They don't know about HTTP.
- `GET /api/notifications` is a Server-Sent Events stream. Every open browser keeps one connection open and the controller writes one message per event to every connection. So every browser gets exactly one toast per registration.
- I chose SSE and not WebSockets because the messages only go from the server to the browser. SSE is plain HTTP, needs no extra library on both sides, and `EventSource` reconnects by itself after a redeploy or when a laptop wakes up.
- Privacy: the registration message only has `eventId` and `eventTitle`. The name and email are never put in the message, so they can't leak, even in the network tab. A test checks this.
- The message is only sent after the registration is saved. A refused registration (full, already registered) sends nothing.
- Hostinger runs the app behind a proxy. Proxies can buffer a stream or close a connection that looks idle, so the stream sends `X-Accel-Buffering: no`, `Cache-Control: no-transform` and a comment line every 25 seconds.
- Frontend: `web/src/api/notifications.js` opens the `EventSource` (components never talk to the API directly), `ToastStack.vue` shows the toasts for 6 seconds with a link to the event and a close button. `aria-live="polite"` makes a screen reader read them. On a phone they use the full width at the bottom.
- This works because the app runs as one process, the same reason as the memory cache. With more servers the bus would need Redis pub/sub or RabbitMQ so every server hears every event.

## Tests

- `api/tests/integration/mcp.test.mjs`: initialize, notifications, tools/list, every tool, the error cases.
- `api/tests/integration/notifications.test.mjs`: starts the app on a free port and opens real streams. Two "browsers" both get the new event, a registration gives exactly one message without name or email, a registration through MCP also notifies.
- `web/tests/ToastStack.test.js`: fake `EventSource`, checks the texts, the link, closing and hiding after 6 seconds.

## How to try the MCP server

With the MCP Inspector: `npx @modelcontextprotocol/inspector`, transport "Streamable HTTP", URL `https://<domain>/api/mcp`.

In Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "campus-events": {
      "command": "npx",
      "args": ["mcp-remote", "https://<domain>/api/mcp"]
    }
  }
}
```

With curl:

```bash
curl -X POST https://<domain>/api/mcp -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_upcoming_events","arguments":{}}}'
```

## Sources

- https://modelcontextprotocol.io/specification/2025-06-18/basic/transports (Streamable HTTP, when to answer 202 and 405)
- https://modelcontextprotocol.io/specification/2025-06-18/server/tools (tools/list, tools/call, isError)
- https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events
- https://stackoverflow.com/questions/13672743/eventsource-server-sent-events-through-nginx (why a proxy needs `X-Accel-Buffering: no`)
