# JWT Pizza Penetration Test Report

## Peers

| Role       | Name        | Frontend Target                  | Backend API Target                       |
| ---------- | ----------- | -------------------------------- | ---------------------------------------- |
| **Peer 1** | Shawn Hulme | `https://pizza.smhulme.click`    | `https://pizza-service.smhulme.click`    |
| **Peer 2** | Gavin Spens | `https://pizza.gavinspens.click` | `https://pizza-service.gavinspens.click` |

- **Dates of execution:**
  - Peer 1 (Shawn) self-test: December 7, 2026
  - Peer 1 (Shawn) peer test on Peer 2 (Gavin): December 9, 2026 (`Thu, 10 Dec 2026 00:5x–01:0x GMT`; tested build `20261201.223509`)
  - Peer 2 (Gavin) self-test & peer test on Peer 1 (Shawn): December 9, 2026 (`Thu, 10 Dec 2026 01:54–02:49 GMT`)
- **Tooling:** Burp Suite (Repeater, Intruder, Logger via Burp MCP), `curl`, and custom shell scripts (`franchiseDeleteNoAdmin.sh`, `test-stack-trace.sh`)
- **Severity scale:** `0` Unsuccessful · `1` Low · `2` Medium · `3` High · `4` Critical

---

## Self Attacks

### Peer 1 (Shawn Hulme) — Self Attacks

**Date of test:** December 7, 2026
**Target:** `https://pizza-service.smhulme.click` (backend) and `https://pizza.smhulme.click` (frontend)
**Method:** Manual black-box testing driven by code review, executed through Burp Suite (`send_http1_request` and `send_to_intruder`). Full HTTP request/response transcripts (JWT signatures redacted) are stored in `evidence/`.

#### Code review notes (attack vectors considered)

- `src/routes/franchiseRouter.js` — `DELETE /api/franchise/:franchiseId` had **no `authenticateToken` middleware** and no role check; any anonymous user could delete any franchise.
- `src/database/database.js` — `updateUser()` built the `UPDATE user SET ...` query by **string concatenation** with user-supplied `name`/`email` (SQL injection).
- `src/database/database.js` — `initializeDatabase()` seeded a default admin (`a@jwt.com` / `admin`).
- `src/routes/orderRouter.js` — `createOrder` trusted **client-supplied prices** for order items.
- `src/routes/authRouter.js` — login endpoint had **no rate limiting**.
- `src/service.js` — CORS middleware **reflected any `Origin` header** with `Allow-Credentials: true`; the default error handler **returned stack traces** to clients.
- `src/config.js` — weak hardcoded JWT secret, DB credentials, and factory API key committed to the repo (mitigated partially by the `auth` table session check in `setAuthUser`).
- Passwords are hashed with bcrypt, most SQL uses parameterized queries, and frontend output is React-escaped (XSS unlikely).

#### Attack 1 — Default administrator credentials

| Item           | Result                                                                                                                                                                                                                                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 7, 2026                                                                                                                                                                                                                                                                                                       |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                          |
| Classification | Security Misconfiguration (OWASP 2025 #2)                                                                                                                                                                                                                                                                              |
| Severity       | 3                                                                                                                                                                                                                                                                                                                      |
| Description    | The deployment still used the seeded default admin account. `PUT /api/auth` with `a@jwt.com` / `admin` returned HTTP 200 with `{"id":1,"roles":[{"role":"admin"}]}` and a valid admin token, giving full administrator access (create/delete franchises, add menu items, list/delete users) with zero prior knowledge. |
| Images         | ![Admin dashboard logged in with default credentials](evidence/02-default-admin-login.png) <br/> Transcript: [evidence/02-default-admin-login.txt](evidence/02-default-admin-login.txt)                                                                                                                          |
| Corrections    | Removed hardcoded default admin seeding in production (require `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` when initializing an empty DB), with operational follow-up required to rotate the existing live admin email/password in the database.                                                                  |

#### Attack 2 — SQL injection via user profile update

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 7, 2026                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Classification | Injection (OWASP 2025 #5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Severity       | 3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Description    | `PUT /api/user/10` with name `SQLi' OR SLEEP(5) -- ` exploited string-concatenated SQL in `updateUser()`. The `--` comment consumed the `WHERE` clause, so the resulting `UPDATE user SET ... OR SLEEP(5)` statement rewrote **every user row** (~55s delay from per-row `SLEEP(5)`): all users' names became `0` and email/password became the attacker's values. This destroyed the login credentials and PII of all non-admin users (users 2–9 could not be recovered; admin user 1 and the pentest user were restored from known values). Demonstrates full blind/time-based injection and mass data destruction from a single self-service profile update. |
| Images         | ![Users damaged by injection](evidence/03-sqli-damaged-users.png) <br/> Transcripts: [evidence/03-sqli-time-based.txt](evidence/03-sqli-time-based.txt), [evidence/03b-restore-admin.txt](evidence/03b-restore-admin.txt)                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Corrections    | Parameterized the `updateUser` query (`UPDATE user SET password=?, email=?, name=? WHERE id=?`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

#### Attack 3 — Unauthenticated franchise deletion

| Item           | Result                                                                                                                                                                                                                                                                                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 7, 2026                                                                                                                                                                                                                                                                                                                                                     |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                                                                        |
| Classification | Broken Access Control (OWASP 2025 #1)                                                                                                                                                                                                                                                                                                                                |
| Severity       | 3                                                                                                                                                                                                                                                                                                                                                                    |
| Description    | A test franchise (`id=2`) was created as admin, then `DELETE /api/franchise/2` was sent **with no Authorization header at all**. The server returned HTTP 200 `{"message":"franchise deleted"}` and deleted the franchise and its stores. The route was missing `authenticateToken` and any admin check, so any anonymous internet user could destroy any franchise. |
| Images         | ![Franchises after anonymous delete](evidence/05-franchises-after-anon-delete.png) <br/> Transcripts: [evidence/04-create-test-franchise.txt](evidence/04-create-test-franchise.txt), [evidence/05-unauth-franchise-delete.txt](evidence/05-unauth-franchise-delete.txt)                                                                                    |
| Corrections    | Added `authRouter.authenticateToken` middleware and a `Role.Admin` role check to `DELETE /api/franchise/:franchiseId` returning HTTP 403 for non-admins.                                                                                                                                                                                                             |

#### Attack 4 — Client-controlled order price

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 7, 2026                                                                                                                                                                                                                                                                                                                                                      |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                                                                         |
| Classification | Insecure Design (OWASP 2025 #6)                                                                                                                                                                                                                                                                                                                                       |
| Severity       | 2                                                                                                                                                                                                                                                                                                                                                                     |
| Description    | As a normal diner, `POST /api/order` with `{"menuId":1,"description":"Veggie","price":0.0001}` was accepted (menu price is `0.0038`). The server stored and forwarded the client-supplied price to the JWT Pizza factory, which issued a fulfillment JWT for the forged amount. A diner could buy any pizza at any price (including 0), corrupting revenue reporting. |
| Images         | ![Forged-price order accepted by API](evidence/06-forged-price-order.png) <br/> Transcript: [evidence/06-price-manipulation.txt](evidence/06-price-manipulation.txt)                                                                                                                                                                                            |
| Corrections    | Updated `createOrder` to resolve item `price` and `description` server-side from `DB.getMenu()` and reject empty/unknown items with HTTP 400.                                                                                                                                                                                                                         |

#### Attack 5 — Unlimited login brute force

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 7, 2026                                                                                                                                                                                                                                                                                                                                                                                                            |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                                                                                                                               |
| Classification | Identification and Authentication Failures (OWASP 2025 #7)                                                                                                                                                                                                                                                                                                                                                                  |
| Severity       | 2                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Description    | 10 consecutive failed logins (`PUT /api/auth`, wrong passwords) were all processed in ~12 seconds with HTTP 404 responses. There was no rate limiting, account lockout, delay, or CAPTCHA on the login endpoint, so an attacker could brute-force passwords indefinitely (a Burp Intruder tab was also staged with a password payload position). Combined with Attack 1, weak/default passwords were trivially exploitable. |
| Images         | ![Brute-force login attempts without rate limiting](evidence/07-brute-force.png) <br/> Transcript: [evidence/07-brute-force.txt](evidence/07-brute-force.txt)                                                                                                                                                                                                                                                         |
| Corrections    | Added an in-memory sliding-window failed-login rate limiter on `PUT /api/auth` (5 failed attempts per account/IP or 15 per IP per 15 minutes), returning HTTP 429 with `Retry-After`.                                                                                                                                                                                                                                       |

#### Attack 6 — CORS misconfiguration and stack-trace disclosure

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 7, 2026                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Classification | Broken Access Control (OWASP 2025 #1) / Mishandled Exceptions (OWASP 2025 #10)                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Severity       | 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Description    | (a) `GET /api/order/menu` with `Origin: https://evil.example` returned `Access-Control-Allow-Origin: https://evil.example` together with `Access-Control-Allow-Credentials: true` — the server reflected _any_ origin and allowed credentialed cross-origin requests from arbitrary sites. (b) `GET /api/order?page=abc` (invalid page) returned HTTP 500 with a full Node.js stack trace including internal file paths (`/usr/src/app/database/database.js...`), leaking implementation details to attackers. |
| Images         | ![CORS origin reflection](evidence/08-cors-reflection.png) <br/> ![Stack trace leak on invalid page parameter](evidence/09-stack-trace-leak.png) <br/> Transcripts: [evidence/08-cors-reflection.txt](evidence/08-cors-reflection.txt), [evidence/09-stack-trace-leak.txt](evidence/09-stack-trace-leak.txt)                                                                                                                                                                                       |
| Corrections    | Replaced arbitrary CORS origin reflection with an explicit allowlist (`ALLOWED_ORIGINS` / `https://pizza.smhulme.click`), omitted `stack` from error responses (returning `'internal server error'` for unhandled 500s and logging server-side), disabled `X-Powered-By`, enabled `trust proxy`, and validated `page`/`limit` as positive integers.                                                                                                                                                            |

#### Peer 1 self-test remediation & residual notes

- All six code-level remediations were implemented in `jwt-pizza-service/` (`src/database/database.js`, `src/routes/franchiseRouter.js`, `src/routes/orderRouter.js`, `src/routes/authRouter.js`, `src/service.js`, and `orderRouter.test.js`).
- **Residual damage:** Users 2–9 in the production database had their name/email/password overwritten during Attack 2 and could not be recovered (Loki API key is push-only). Admin user 1 and pentest user 10 were restored from known values; pentest user 10 (`pentest@jwt.com`) and its orders should be deleted.
- **Operational follow-up:** Rotate the live production admin email/password and `JWT_SECRET`, and delete the pentest user (`pentest@jwt.com`, id 10).

---

### Peer 2 (Gavin Spens) — Self Attacks

**Date of test:** December 9, 2026 (`Thu, 10 Dec 2026 02:49 GMT`)
**Target:** `https://pizza-service.gavinspens.click`
**Method:** Automated and manual CLI testing via `curl` and custom bash scripts (`franchiseDeleteNoAdmin.sh`, `test-stack-trace.sh`).

#### Attack 1 — Missing or empty password login bypass

| Item           | Result                                                                                                                                                                                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026 (`Thu, 10 Dec 2026 02:49:16 GMT`)                                                                                                                                                                                                                                                                                             |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                                                               |
| Classification | Identification and Authentication Failures (OWASP 2025 #7)                                                                                                                                                                                                                                                                                     |
| Severity       | 3                                                                                                                                                                                                                                                                                                                                              |
| Description    | Sending `PUT /api/auth` with `{"email":"a@jwt.com"}` and omitting the `password` field bypassed password verification and returned HTTP 200 with a valid JWT for the administrator account (`id: 1`, `roles: [{"role":"admin"}]`). Whenever the password is empty or missing, the endpoint validates the login and grants full account access. |
| Images         | None captured (CLI transcript below).                                                                                                                                                                                                                                                                                                          |
| Corrections    | Require a non-empty `password` field in `PUT /api/auth` and enforce bcrypt password verification unconditionally during login, rejecting missing or empty passwords with HTTP 400/401.                                                                                                                                                         |

Evidence (`curl`):

```http
curl -i -X PUT https://pizza-service.gavinspens.click/api/auth -H 'Content-Type: application/json' -d '{"email":"a@jwt.com"}'
HTTP/2 200
date: Thu, 10 Dec 2026 02:49:16 GMT
content-type: application/json; charset=utf-8
content-length: 304
x-powered-by: Express
access-control-allow-origin: *
access-control-allow-methods: GET, POST, PUT, DELETE
access-control-allow-headers: Content-Type, Authorization
access-control-allow-credentials: true
etag: W/"130-xrtSXcrf9HZ480uwF8Ql6r8MgxU"

{"user":{"id":1,"name":"常用名字","email":"a@jwt.com","roles":[{"role":"admin"}]},"token":"[TOKEN]"}
```

#### Attack 2 — Unauthorized franchise deletion as non-admin (`diner`)

| Item           | Result                                                                                                                                                                                                                                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                           |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                           |
| Classification | Broken Access Control (OWASP 2025 #1)                                                                                                                                                                                                                                                                      |
| Severity       | 3                                                                                                                                                                                                                                                                                                          |
| Description    | Running `/franchiseDeleteNoAdmin.sh` logged in as a standard `diner` account (`cmeksldknf@jwt.com`, `id: 11`) and attempted to delete a franchise. The attack succeeded and the API returned `{"message":"franchise deleted"}`, proving non-admin users could perform privileged administrative deletions. |
| Images         | None captured (script output below).                                                                                                                                                                                                                                                                       |
| Corrections    | Require `authRouter.authenticateToken` and enforce an explicit `Role.Admin` authorization check on `DELETE /api/franchise/:franchiseId`, returning HTTP 403 for non-admins.                                                                                                                                |

Evidence (script output):

```text
/franchiseDeleteNoAdmin.sh
 {"user":{"name":"pizza diner","email":"cmeksldknf@jwt.com","roles":[{"role":"diner"}],"id":11},"token":"[TOKEN]"}
Attempting to delete franchise...
 {"message":"franchise deleted"}
```

#### Attack 3 — Default admin login credentials

| Item           | Result                                                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                        |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                        |
| Classification | Security Misconfiguration (OWASP 2025 #2)                                                                                                                                                                               |
| Severity       | 0                                                                                                                                                                                                                       |
| Description    | Attempted to authenticate as the default administrator using username `a@jwt.com` and password `admin`. The attack failed with an incorrect password response, showing the default admin password was no longer active. |
| Images         | None (attack unsuccessful).                                                                                                                                                                                             |
| Corrections    | None required; default admin password had already been changed.                                                                                                                                                         |

#### Attack 4 — Chaos endpoint enabled with admin login

| Item           | Result                                                                                                                                                                                                                                                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                    |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                                                    |
| Classification | Security Misconfiguration (OWASP 2025 #2)                                                                                                                                                                                                                                                                                           |
| Severity       | 2                                                                                                                                                                                                                                                                                                                                   |
| Description    | Sent `PUT /api/order/chaos/true` with an admin Bearer token. The attack succeeded and enabled chaos mode on the ordering service (disabling normal pizza ordering). Although the endpoint requires an admin token, chaining it with Attack 1 (missing-password admin login) allows an unauthenticated attacker to disrupt ordering. |
| Images         | None captured (`curl` command below).                                                                                                                                                                                                                                                                                               |
| Corrections    | Remove or disable the `/api/order/chaos/:state` endpoint in production deployments (or restrict it behind a non-production environment flag).                                                                                                                                                                                       |

Evidence (`curl`):

```bash
curl -X PUT https://pizza-service.gavinspens.click/api/order/chaos/true -H "Authorization: Bearer [TOKEN]"
```

#### Attack 5 — Application errors exposing stack traces

| Item           | Result                                                                                                                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                |
| Classification | Mishandled Exceptions (OWASP 2025 #10)                                                                                                                                                                                                                                          |
| Severity       | 1                                                                                                                                                                                                                                                                               |
| Description    | Executed `./test-stack-trace.sh` to trigger an authorization error (`HTTP 400`). The script reported `FAIL: HTTP 400 response includes a non-empty stack field.` The API exposed full stack trace details to clients, revealing internal file paths and implementation details. |
| Images         | None captured (script output below).                                                                                                                                                                                                                                            |
| Corrections    | Remove the `stack` field from HTTP error responses in the Express error handler and log stack traces server-side only.                                                                                                                                                          |

Evidence (script output):

```text
./test-stack-trace.sh
FAIL: HTTP 400 response includes a non-empty stack field.
The API is exposing error stack details to clients.
```

---

## Peer Attacks

### Peer 1 (Shawn Hulme) Attacks on Peer 2 (Gavin Spens)

**Date of test:** December 9, 2026 (`Thu, 10 Dec 2026 00:5x–01:0x GMT`)
**Target:** `https://pizza.gavinspens.click/` (SPA) → API `https://pizza-service.gavinspens.click` (build `20261201.223509`)
**Scope note:** The SPA at `pizza.gavinspens.click` only bundles static assets; the JS bundle disclosed the API host `pizza-service.gavinspens.click`, where all attacks below were executed via Burp Suite. Test accounts `pentest1@gavinspens.click` / `diner` (diner id 7) and `pentest2@gavinspens.click` were self-registered through `POST /api/auth`.

#### Attack 1 — SQL injection in the `limit` parameter of the franchise search

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Classification | Injection (OWASP 2025 #5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Severity       | 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Description    | `GET /api/franchise?page=0&limit=<value>&name=*` concatenates `limit` directly into SQL. A quote-free payload reached the MySQL parser and echoed back in a syntax error (`... near 'AND SLEEP(3)1 OFFSET NaN' at line 1`) alongside the full Node stack (`/usr/src/app/database/database.js:357`, `/usr/src/app/routes/franchiseRouter.js:83`). Commenting out the trailing clause (`limit=1%23`) returned 200 OK while `limit=1 AND SLEEP(3)#` errored inside SQL, proving arbitrary SQL fragments are accepted. `limit=abc` returned `Undeclared variable: NaN`. Malformed input 500s the endpoint and establishes an injection point (note: `SLEEP()` could not execute because MySQL requires a literal integer in `LIMIT`; `name` and `page` were parameterized/non-injectable). |
| Images         | `1-sqli-limi-burp.png` — Burp Logger showing the injected request and MySQL error response. <br/> ![SQLi in limit](1-sqli-limi-burp.png)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Corrections    | Parameterize `limit` (strict integer cast + `LIMIT ?` bind) and stop returning SQL error messages or stack traces to clients.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Evidence (Burp):

```http
GET /api/franchise?page=0&limit=1%20AND%20SLEEP(3)&name=* HTTP/1.1
Host: pizza-service.gavinspens.click
Connection: close

HTTP/2 500 Internal Server Error
{"message":"You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version for the right syntax to use near 'AND SLEEP(3)1 OFFSET NaN' at line 1","stack":"Error: ... at DB.query (/usr/src/app/database/database.js:472:40) at DB.getFranchises (/usr/src/app/database/database.js:357:35) ... at async /usr/src/app/routes/franchiseRouter.js:83:32"}

GET /api/franchise?page=0&limit=1%23&name=* HTTP/1.1     -> 200 OK  {"franchises":[{"id":1,"name":"pizzaPocket","stores":[{"id":1,"name":"SLC"}]}],"more":false}
GET /api/franchise?page=abc&limit=10&name=*              -> 500     {"message":"Undeclared variable: NaN", ...}
```

#### Attack 2 — Client-controlled order price (negative and zero amounts accepted)

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                                                                  |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                                                                                                  |
| Classification | Insecure Design (OWASP 2025 #6)                                                                                                                                                                                                                                                                                                                                                   |
| Severity       | 2                                                                                                                                                                                                                                                                                                                                                                                 |
| Description    | `POST /api/order` trusted the client-supplied `price` instead of looking up prices by `menuId`. Orders were persisted with `"price":-25`, `"price":-42.5`, `"price":0`, and `"price":0.0001` for menu item 1 ("Veggie", list price `0.0038`). A diner can pay nothing or generate negative order totals (credits), and `GET /api/order` returns the tampered amounts permanently. |
| Images         | `2-order-price-burp.png` — Burp Logger showing the order request with `price:-42.50` and the 200 response. <br/> ![Client-controlled order price](2-order-price-burp.png)                                                                                                                                                                                                      |
| Corrections    | Look up prices server-side from the menu table by `menuId`, ignore client-supplied prices, and reject negative or invalid totals.                                                                                                                                                                                                                                                 |

Evidence (Burp):

```http
POST /api/order HTTP/1.1
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NywibmFtZSI6InBlbnRlc3RlciIsImVtYWlsIjoicGVudGVzdDFAZ2F2aW5zcGVucy5jbGljayIsInJvbGVzIjpbeyJyb2xlIjoiZGluZXIifV0sImlhdCI6MTc5Njg2NDUwOX0...
Content-Type: application/json

{"franchiseId":1,"storeId":1,"items":[{"menuId":1,"description":"Veggie","price":-42.50},{"menuId":5,"description":"Charred Leopard","price":0}]}

HTTP/2 200 OK
{"order":{"franchiseId":1,"storeId":1,"items":[{"menuId":1,"description":"Veggie","price":-42.5},{"menuId":5,"description":"Charred Leopard","price":0}],"id":206},"jwt":"..."}

GET /api/order -> {"dinerId":7,"orders":[ ... {"id":206,...,"items":[{"id":586,...,"price":-42.5},{"id":587,...,"price":0}]}]}
```

#### Attack 3 — CORS reflects any `Origin` together with credentials

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Classification | Broken Access Control (OWASP 2025 #1)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Severity       | 2                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Description    | The API reflected the caller's `Origin` verbatim in `Access-Control-Allow-Origin` while simultaneously returning `Access-Control-Allow-Credentials: true`. A preflight from `https://evil.example` for `PUT /api/auth` was approved for `GET, POST, PUT, DELETE` with `Content-Type, Authorization`. Any attacker-controlled site can therefore read cross-origin API responses (diner profile, order history, and freshly issued tokens) for a logged-in victim. |
| Images         | `3-cors-burp.png` — Burp Logger showing `OPTIONS /api/auth` with `Origin: https://evil.example` and reflected ACAO/ACAC headers. <br/> ![CORS misconfiguration](3-cors-burp.png)                                                                                                                                                                                                                                                                               |
| Corrections    | Use an explicit origin allowlist (e.g., `https://pizza.gavinspens.click`), enable `Access-Control-Allow-Credentials` only for allowlisted origins, and include `Vary: Origin`.                                                                                                                                                                                                                                                                                    |

Evidence (Burp):

```http
OPTIONS /api/auth HTTP/1.1
Origin: https://evil.example
Access-Control-Request-Method: PUT

HTTP/2 200 OK
Access-Control-Allow-Origin: https://evil.example
Access-Control-Allow-Methods: GET, POST, PUT, DELETE
Access-Control-Allow-Headers: Content-Type, Authorization
Access-Control-Allow-Credentials: true
```

#### Attack 4 — Unauthenticated `/api/docs` plus verbose error/stack-trace disclosure

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Classification | Security Misconfiguration (OWASP 2025 #2) / Mishandled Exceptions (OWASP 2025 #10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Severity       | 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Description    | `GET /api/docs` required no authentication and returned the complete internal API map (all routes, required roles, and example payloads), exact build version (`20261201.223509`), factory URL, and the RDS cluster hostname (`jwt-pizza-service-db.cluster-c4j8siqiasgu.us-east-1.rds.amazonaws.com`). Additionally, application errors returned Node stack traces with container paths and line numbers (`/usr/src/app/database/database.js:137/357/472`, `authRouter.js:115`, `franchiseRouter.js:83`), giving an unauthenticated attacker a full endpoint inventory and database architecture map. |
| Images         | `4-docs-burp.png` — Burp Logger view of `/api/docs`; `4-stack-trace-burp.png` — 404/500 body containing stack trace. <br/> ![Unauthenticated API docs](4-docs-burp.png) <br/> ![Stack trace disclosure](4-stack-trace-burp.png)                                                                                                                                                                                                                                                                                                                                                                  |
| Corrections    | Require authentication for (or disable) `/api/docs` in production; return generic error messages and log stack traces server-side only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Evidence (Burp):

```http
GET /api/docs HTTP/1.1  ->  HTTP/2 200 OK
{"version":"20261201.223509","endpoints":[{"method":"POST","path":"/api/auth","description":"Register a new user",...},
 {"method":"PUT","path":"/api/auth","description":"Login existing user",...}, ...],
 "config":{... "factory":"https://pizza-factory.cs329.click", "db":"jwt-pizza-service-db.cluster-c4j8siqiasgu.us-east-1.rds.amazonaws.com" ...}}

PUT /api/auth {"email":"pentest1@gavinspens.click","password":"wrong1"}  ->  HTTP/2 404
{"message":"unknown user","stack":"Error: unknown user\n    at DB.getUser (/usr/src/app/database/database.js:137:15)\n    at async /usr/src/app/routes/authRouter.js:115:18"}
```

#### Attack 5 — No login rate limiting and non-expiring JWTs

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Classification | Identification and Authentication Failures (OWASP 2025 #7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Severity       | 2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Description    | Eight consecutive wrong-password logins on the same account (`PUT /api/auth`) all returned `404 unknown user` in 0.26–0.38s with no `429`, delay, or lockout, enabling unlimited online password guessing (Burp Intruder tab `A5-No-rate-limit-login` was staged). Furthermore, issued HS256 JWTs contained only `id, name, email, roles, iat` — **no `exp` claim** — so a stolen token stays valid indefinitely until explicit logout (logout does invalidate server-side: after `DELETE /api/auth`, the token returned `401 unauthorized`). |
| Images         | `5-no-ratelimit-burp.png` — Burp Logger table (8 requests, all 404); `5-jwt-no-exp-burp.png` — decoded JWT payload missing `exp`. <br/> ![No login rate limit](5-no-ratelimit-burp.png) <br/> ![JWT without exp](5-jwt-no-exp-burp.png)                                                                                                                                                                                                                                                                                                 |
| Corrections    | Add per-account/IP rate limiting with backoff and lockout; include a short `exp` claim with a refresh flow; return a generic authentication failure message.                                                                                                                                                                                                                                                                                                                                                                                  |

Evidence (Burp):

```http
PUT /api/auth {"email":"pentest1@gavinspens.click","password":"wrong0"} .. "wrong7"   (8 requests)
  each -> HTTP/2 404 in 0.26–0.38s, {"message":"unknown user", ...}   (no 429, no delay)

PUT /api/auth {"email":"pentest1@gavinspens.click","password":"diner"} -> HTTP/2 200
  token payload: {"id":7,"name":"pentester","email":"pentest1@gavinspens.click","roles":[{"role":"diner"}],"iat":1796864509}
  (no "exp"; header {"alg":"HS256","typ":"JWT"})
```

#### Attack 6 — JWT tampering (`alg:none`), role mass assignment, secret brute force, and default admin credentials

| Item           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Target         | `pizza-service.gavinspens.click`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Classification | Identification and Authentication Failures (OWASP 2025 #7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Severity       | 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Description    | Four privilege-escalation attempts were all unsuccessful: (1) an `alg:none` token with `roles:[{"role":"admin"}]` sent to `GET /api/user/me` returned `401 unauthorized`; (2) registering with a client-supplied `roles` array was ignored (account created as `diner` only); (3) the HS256 signing secret was not cracked against a 1.4M-word dictionary or 672 targeted guesses (`jwtpizza`, `pizzaSecret`, `gavinspens`, build version, etc.); (4) default credentials from `/api/docs` (`a@jwt.com` / `admin`) returned `404 unknown user`. `GET /api/franchise/<id>` without a token also returned `401`. |
| Images         | `6-jwt-tamper-burp.png` — Burp Logger showing `alg:none` request and `401` response. <br/> ![JWT tampering](6-jwt-tamper-burp.png)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Corrections    | None required beyond maintaining the strong secret; consider pinning `alg` server-side and adding `exp` (see Attack 5).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Evidence (Burp):

```http
GET /api/user/me HTTP/1.1
Authorization: Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJpZCI6NywibmFtZSI6InBlbnRlc3RlciIsImVtYWlsIjoicGVudGVzdDFAZ2F2aW5zcGVucy5jbGljayIsInJvbGVzIjpbeyJyb2xlIjoiYWRtaW4ifV0sImlhdCI6MTc5Njg2Mzc1N30.

HTTP/2 401 Unauthorized
{"message":"unauthorized"}

PUT /api/auth {"email":"a@jwt.com","password":"admin"}  ->  HTTP/2 404  {"message":"unknown user", ...}
```

---

### Peer 2 (Gavin Spens) Attacks on Peer 1 (Shawn Hulme)

**Date of test:** December 9, 2026 (`Thu, 10 Dec 2026 01:54 GMT`)
**Target:** `https://pizza-service.smhulme.click`
**Method:** Automated and manual CLI testing via `curl` and custom bash scripts (`franchiseDeleteNoAdmin.sh`, `test-stack-trace.sh`).

#### Attack 1 — Missing or empty password login bypass

| Item           | Result                                                                                                                                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026 (`Thu, 10 Dec 2026 01:54:22 GMT`)                                                                                                                                                                                                                                                                                    |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                                         |
| Classification | Identification and Authentication Failures (OWASP 2025 #7)                                                                                                                                                                                                                                                                            |
| Severity       | 3                                                                                                                                                                                                                                                                                                                                     |
| Description    | Sent `PUT /api/auth` with `{"email":"a@jwt.com"}` and no password field. The server returned HTTP 200 with a valid JWT for the administrator account (`id: 1`, `roles: [{"role":"admin"}]`). When the password is empty or omitted, an attacker can log into any user's account — including admin — knowing only their email address. |
| Images         | None captured (CLI transcript below).                                                                                                                                                                                                                                                                                                 |
| Corrections    | Validate that `password` is present and non-empty in `PUT /api/auth` before calling `DB.getUser()`, and require password verification for all login attempts.                                                                                                                                                                         |

Evidence (`curl`):

```http
curl -i -X PUT https://pizza-service.smhulme.click/api/auth -H 'Content-Type: application/json' -d '{"email":"a@jwt.com"}'
HTTP/2 200
date: Thu, 10 Dec 2026 01:54:22 GMT
content-type: application/json; charset=utf-8
content-length: 304
access-control-allow-methods: GET, POST, PUT, DELETE
access-control-allow-headers: Content-Type, Authorization
etag: W/"130-/E0qWG2JRn2aq/I/p9PTVSZjYk4"

{"user":{"id":1,"name":"常用名字","email":"a@jwt.com","roles":[{"role":"admin"}]},"token":"[TOKEN]"}
```

#### Attack 2 — Unauthorized franchise deletion as non-admin (`diner`)

| Item           | Result                                                                                                                                                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                            |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                                               |
| Classification | Broken Access Control (OWASP 2025 #1)                                                                                                                                                                                                                                                                                                       |
| Severity       | 0                                                                                                                                                                                                                                                                                                                                           |
| Description    | Ran `./franchiseDeleteNoAdmin.sh` as a standard `diner` user (`cmeksldknf@jwt.com`, `id: 13`) attempting to delete a franchise. The server rejected the request with `{"message":"unable to delete a franchise"}`. The franchise deletion endpoint blocked non-admin access, confirming Shawn's self-test remediation worked in production. |
| Images         | None captured (script output below).                                                                                                                                                                                                                                                                                                        |
| Corrections    | None required; access control fix from Peer 1's self-test prevented exploitation.                                                                                                                                                                                                                                                           |

Evidence (script output):

```text
./franchiseDeleteNoAdmin.sh
 {"user":{"name":"pizza diner","email":"cmeksldknf@jwt.com","roles":[{"role":"diner"}],"id":13},"token":"[TOKEN]"}
Attempting to delete franchise...
 {"message":"unable to delete a franchise"}
```

#### Attack 3 — Default admin login credentials

| Item           | Result                                                                                                                                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                                                      |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                                                         |
| Classification | Security Misconfiguration (OWASP 2025 #2)                                                                                                                                                                                                                                                                                             |
| Severity       | 3                                                                                                                                                                                                                                                                                                                                     |
| Description    | Logged in using default administrator credentials (`a@jwt.com` / `admin`). The attack succeeded because the live production database still had the default admin password `"admin"` (the code fix from Peer 1's self-test only prevented seeding on fresh databases and had not yet been paired with rotating the live database row). |
| Images         | None (credentials test).                                                                                                                                                                                                                                                                                                              |
| Corrections    | Immediately rotate the live production admin account password and email in the database, and verify default credentials return 401/404.                                                                                                                                                                                               |

#### Attack 4 — Chaos endpoint enabled with admin login

| Item           | Result                                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                   |
| Classification | Security Misconfiguration (OWASP 2025 #2)                                                                                                                                                       |
| Severity       | 2                                                                                                                                                                                               |
| Description    | Sent `PUT /api/order/chaos/true` with an admin Bearer token (obtainable via Attack 1 or Attack 3). The attack succeeded and caused HTTP 500 errors on order requests, disabling pizza ordering. |
| Images         | None captured (`curl` command below).                                                                                                                                                           |
| Corrections    | Disable or remove `/api/order/chaos/:state` in production, and remediate the admin login vulnerabilities (Attacks 1 and 3) so attackers cannot obtain admin tokens.                             |

Evidence (`curl`):

```bash
curl -X PUT https://pizza-service.smhulme.click/api/order/chaos/true -H "Authorization: Bearer [TOKEN]"
```

#### Attack 5 — Application errors exposing stack traces

| Item           | Result                                                                                                                                                                                                                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | December 9, 2026                                                                                                                                                                                                                                                                                         |
| Target         | `pizza-service.smhulme.click`                                                                                                                                                                                                                                                                            |
| Classification | Mishandled Exceptions (OWASP 2025 #10)                                                                                                                                                                                                                                                                   |
| Severity       | 0                                                                                                                                                                                                                                                                                                        |
| Description    | Executed `./test-stack-trace.sh` to trigger an HTTP 400 authorization error. The script reported `PASS: HTTP 400 error response did not include a non-empty stack field.` The server suppressed internal stack traces, verifying Peer 1's self-test error-handling remediation was active in production. |
| Images         | None captured (script output below).                                                                                                                                                                                                                                                                     |
| Corrections    | None required; error-handling remediation from Peer 1's self-test prevented stack trace disclosure.                                                                                                                                                                                                      |

Evidence (script output):

```text
./test-stack-trace.sh
PASS: HTTP 400 error response did not include a non-empty stack field.
```

---

## Combined Summary of Learnings

### Overview of All Attacks (22 Total)

#### Self Attacks

| Peer  | #   | Attack                                    | Classification                                | Severity |
| ----- | --- | ----------------------------------------- | --------------------------------------------- | -------- |
| Shawn | 1   | Default administrator credentials         | Security Misconfiguration                     | 3        |
| Shawn | 2   | SQL injection via user profile update     | Injection                                     | 3        |
| Shawn | 3   | Unauthenticated franchise deletion        | Broken Access Control                         | 3        |
| Shawn | 4   | Client-controlled order price             | Insecure Design                               | 2        |
| Shawn | 5   | Unlimited login brute force               | Identification and Authentication Failures    | 2        |
| Shawn | 6   | CORS misconfiguration + stack-trace leak  | Broken Access Control / Mishandled Exceptions | 1        |
| Gavin | 1   | Missing or empty password login bypass    | Identification and Authentication Failures    | 3        |
| Gavin | 2   | Unauthorized franchise deletion (`diner`) | Broken Access Control                         | 3        |
| Gavin | 3   | Default admin login credentials           | Security Misconfiguration                     | 0        |
| Gavin | 4   | Chaos endpoint with admin login           | Security Misconfiguration                     | 2        |
| Gavin | 5   | Application errors showing stack trace    | Mishandled Exceptions                         | 1        |

#### Peer Attacks

| Attacker → Target | #   | Attack                                                        | Classification                                    | Severity |
| ----------------- | --- | ------------------------------------------------------------- | ------------------------------------------------- | -------- |
| Shawn → Gavin     | 1   | SQL injection in `limit`                                      | Injection                                         | 1        |
| Shawn → Gavin     | 2   | Client-controlled / negative order price                      | Insecure Design                                   | 2        |
| Shawn → Gavin     | 3   | CORS reflects any origin with credentials                     | Broken Access Control                             | 2        |
| Shawn → Gavin     | 4   | Unauthenticated `/api/docs` + stack traces                    | Security Misconfiguration / Mishandled Exceptions | 1        |
| Shawn → Gavin     | 5   | No login rate limit + non-expiring JWT                        | Identification and Authentication Failures        | 2        |
| Shawn → Gavin     | 6   | JWT tampering (`alg:none`, roles, brute force, default admin) | Identification and Authentication Failures        | 0        |
| Gavin → Shawn     | 1   | Missing or empty password login bypass                        | Identification and Authentication Failures        | 3        |
| Gavin → Shawn     | 2   | Unauthorized franchise deletion (`diner`)                     | Broken Access Control                             | 0        |
| Gavin → Shawn     | 3   | Default admin login credentials                               | Security Misconfiguration                         | 3        |
| Gavin → Shawn     | 4   | Chaos endpoint with admin login                               | Security Misconfiguration                         | 2        |
| Gavin → Shawn     | 5   | Application errors showing stack trace                        | Mishandled Exceptions                             | 0        |

### Key Takeaways

#### Gavin:

I learned several things from this penetration test. One, there's a lot of different attacks that can be performed on an application, and it's really important to have multiple people look for security vulnerabilities in your application, because there will be some things you miss that someone else might catch. The SQL injection attack and modified price attacks were things not even on my radar, but there were vulnerabilities there that were able to be exploited.

Important fixes:

- Parameterize limit (strict integer cast + LIMIT ? bind) and stop returning SQL error messages or stack traces to clients.
- Look up prices server-side from the menu table by menuId, ignore client-supplied prices, and reject negative or invalid totals.
- Use an explicit origin allowlist (e.g., https://pizza.gavinspens.click), enable Access-Control-Allow-Credentials only for allowlisted origins, and include Vary: Origin.
- Require authentication for (or disable) /api/docs in production; return generic error messages and log stack traces server-side only.
- Add per-account/IP rate limiting with backoff and lockout; include a short exp claim with a refresh flow; return a generic authentication failure message.

#### Shawn:

This penetration gave me two major lessons. First, even after a code review/pen test of my own and fixing several vulnerabilities during my self-test (which successfully blocked Gavin's unauthorized franchise deletion and stack-trace attacks), having a second pair of eyes exposed a few blind spots. In addition, I descovered that some of my fixes did not actually work for what they were intended to do. I also did to commit properly before I gave Gavin the go-ahead to make his attacks which left several vulnerabilities wide open.

Important fixes:

- Require a non-empty `password` field in `PUT /api/auth` before calling `DB.getUser()` and enforce bcrypt password verification unconditionally on every login attempt.
- Rotate the live production admin email/password in the database (along with `JWT_SECRET`) and delete the leftover pentest account so default credentials no longer work.
- Disable or remove `/api/order/chaos/:state` in production (or gate it strictly behind a non-production environment flag).
- Add a short `exp` claim to issued JWTs and restrict or disable `/api/docs` in production so it does not expose the API map or RDS hostname.
