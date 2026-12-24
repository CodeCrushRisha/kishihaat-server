# KrishiHaat Server

Backend API for **KrishiHaat** — a Bangladeshi platform where buyers pre-order harvest batches directly from farmers (fresh produce, per-kg pricing, district-based delivery, secure SSLCommerz payment).

Built with **Express (ESM) + Mongoose**, following a feature-based modular architecture: every feature owns its `model`, `service`, `controller` and `route`. The Google Gemini API is called with Node's built-in `fetch` — no framework beyond Express.

## Project structure

```
index.js                     — app wiring only (cors, json, routers, error middleware, listen)
db.js                        — lazy, cached Mongoose connection (never crashes when the DB is down)
modules/
  crop/    model.js service.js controller.js route.js   — produce catalogue
  batch/   model.js service.js controller.js route.js   — harvest batches + status lifecycle + stats
  order/   model.js service.js controller.js route.js   — pre-orders, cancel/confirm, stats
  payment/ model.js service.js controller.js route.js   — SSLCommerz gateway + payments audit trail
  ai/      gemini.js service.js controller.js route.js  — Harvest Assistant + description writer
```

Conventions:

- **route.js** exports an `express.Router()` mapping HTTP verbs to controller functions.
- **controller.js** parses `req`/`res` (body-shape validation only) and delegates to the service.
- **service.js** holds all business logic, Mongoose queries and aggregation pipelines.
- **model.js** defines the Mongoose schema (`mongoose.model("Crop", schema, "crops")` etc.).
- Every error is JSON: `{ "error": "message" }` with a proper status code. Services attach `err.status`; the central middleware in `index.js` renders it.
- API responses serialise `_id` as a **string**.
- Identity comes from **BetterAuth's `user` collection** (mounted in Next.js) — operators and buyers are referenced by **email** (`operatorEmail`, `buyerEmail`); there is no `userId`/`operatorId` in this API.

## Running

```powershell
npm install
npm start          # node index.js
npm run dev        # node --watch index.js (auto-restart on changes)
```

The server listens on `http://localhost:5000` by default. It starts even when MongoDB is unreachable: the connection is established lazily and retried per request, and endpoints degrade gracefully (empty lists, zeroed stats, AI chat without batch recommendations).

Requirements: Node.js 20+ (global `fetch`), MongoDB (local by default), a Google Gemini API key (AI endpoints only), SSLCommerz credentials (payments only).

## Environment variables (`.env`)

Copy `.env.example` to `.env` and fill in the values:

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | HTTP port | `5000` |
| `CLIENT_URL` | Next.js client base URL — payment success/fail/cancel redirects are built from it | `http://localhost:3000` |
| `MONGODB_URI` | MongoDB connection URI | `mongodb://localhost:27017` |
| `MONGODB_DB` | Database name | `kishihaat` |
| `GEMINI_API_KEY` | Google Gemini API key. **Server-side secret — never expose it to the client.** | *(empty → AI endpoints return 503)* |
| `SSLCOMMERZ_STORE_ID` | SSLCommerz store id | *(empty → payments return 503)* |
| `SSLCOMMERZ_STORE_PASSWORD` | SSLCommerz store password | *(empty → payments return 503)* |
| `SSLCOMMERZ_IS_SANDBOX` | `true` = sandbox gateway, `false` = live gateway | `true` |

## Data model (Mongoose)

| Collection | Key fields |
| --- | --- |
| `crops` | `name` (**unique**, required), `category` (enum: `Fruit`, `Vegetable`, `Rice & Grain`, `Fish`, `Honey & Dairy`, `Spice`), `image`, `season`, `description`, `isActive` (default `true`), timestamps |
| `batches` | `title`, `cropId` (ObjectId → Crop), `cropName`/`category` (copied from the crop), `description`, `image`, `district`, `harvestDate` (**Date**, orders close on this day), `totalKg`, `availableKg`, `pricePerKg`, `minOrderKg` (1), `deliveryCharge` (0), `status` (`open`\|`dispatched`\|`delivered`\|`cancelled`), `operatorEmail`, `operatorName`, `farmName`, timestamps |
| `orders` | `batchId` (ObjectId → Batch), snapshots (`batchTitle`, `cropName`, `image`, `harvestDate`, `operatorEmail`, `farmName`), `buyerName`, `buyerEmail`, `buyerPhone`, `deliveryAddress`, `deliveryDistrict`, `quantityKg`, `pricePerKg`, `deliveryCharge`, `totalAmount` (always server-computed), `status` (`pending`\|`confirmed`\|`dispatched`\|`delivered`\|`failed`\|`cancelled`), `paymentStatus` (`unpaid`\|`paid`\|`refund_pending`), `tranId` (unique), `paidAt`, timestamps |
| `payments` | `orderId`, `batchId`, `tranId`, `valId`, `amount`, `currency` (`BDT`), `status` (`VALID`\|`FAILED`\|`CANCELLED`), `cardType`, `buyerEmail`, `operatorEmail`, `cropName`, timestamps |

**Stock rule:** `batch.availableKg` drops **only after a validated payment** (in `PUT /api/orders/:id/confirm`), never at order creation.

**Batch status lifecycle:** `open → dispatched → delivered`, `open → cancelled` — anything else is rejected with `400 {"error":"This status change is not allowed."}`; `delivered` and `cancelled` are final.

## REST endpoints

All errors are JSON `{ "error": "message" }`.

### Health

```
GET /
→ 200 "kishihaat-server is running"
```

### Crops — `/api/crops`

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| GET | `/api/crops?isActive=1` | `200 Crop[]` (newest first; `isActive=1` active only) | — |
| POST | `/api/crops` | `201 Crop` | `400` |
| PUT | `/api/crops/:id` | `200 Crop` (any fields incl. `isActive`) | `400`, `404` |
| DELETE | `/api/crops/:id` | `200 {success: true}` | `400` (used by a batch), `404` |

```
POST /api/crops
Content-Type: application/json
{ "name": "Tomato", "category": "Vegetable", "season": "Winter",
  "image": "/crops/tomato.jpg", "description": "Juicy local tomatoes." }

→ 201
{ "_id": "665f...", "name": "Tomato", "category": "Vegetable", "season": "Winter",
  "image": "/crops/tomato.jpg", "description": "Juicy local tomatoes.",
  "isActive": true, "createdAt": "2026-08-01T08:00:00.000Z" }

→ 400 { "error": "A crop with this name already exists." }   (duplicate name)
→ 400 { "error": "This crop is used by a batch. Make it inactive instead." }
```

### Batches — `/api/batches`

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| GET | `/api/batches?status=&operatorEmail=&cropId=&limit=` | `200 Batch[]` (newest first) | — |
| GET | `/api/batches/open?limit=&inStock=1` | `200 Batch[]` (`status:"open"`, `inStock=1` also requires stock) | — |
| GET | `/api/batches/:id` | `200 Batch` | `404 {"error":"Batch not found"}` |
| POST | `/api/batches` | `201 Batch` (`availableKg = totalKg`, `status:"open"`) | `400`, `404 {"error":"Crop not found."}` |
| PUT | `/api/batches/:id` | `200 Batch` (open only; never changes `availableKg`/`status`) | `400`, `404` |
| PUT | `/api/batches/:id/status` | `200 {batch, updatedOrders}` | `400`, `403`, `404` |
| DELETE | `/api/batches/:id` | `200 {success: true}` | `400`, `404` |
| GET | `/api/batches/stats?operatorEmail=` | `200 {totalBatches, openBatches, soldKg, revenue, chart}` | — |
| GET | `/api/batches/admin-stats` | `200 {totalBatches, openBatches, totalKg, soldKg, chart}` | — |

```
POST /api/batches
{ "cropId": "665f...", "title": "Fresh Tomato Batch — Cumilla",
  "district": "Cumilla", "harvestDate": "2026-01-10",
  "totalKg": 500, "pricePerKg": 42, "minOrderKg": 5, "deliveryCharge": 60,
  "operatorEmail": "farmer@example.com", "operatorName": "Rahim Uddin",
  "farmName": "Rahim Farm" }
→ 201 { "_id": "666a...", "cropName": "Tomato", "category": "Vegetable", ... }
   (cropName/category are copied from the crop — never from the body)

PUT /api/batches/:id/status
{ "status": "dispatched", "operatorEmail": "farmer@example.com" }
→ 200 { "batch": { ... }, "updatedOrders": 3 }
   transitions: open→dispatched (confirmed orders follow),
                open→cancelled   (confirmed orders → cancelled + refund_pending),
                dispatched→delivered (confirmed/dispatched orders follow)
→ 400 { "error": "This status change is not allowed." }
→ 403 { "error": "You can only manage your own batches." }

GET /api/batches/stats?operatorEmail=farmer@example.com
→ 200 { "totalBatches": 12, "openBatches": 4, "soldKg": 830, "revenue": 36120,
        "chart": [ { "label": "Fresh Tomato Batc…", "value": 320 }, ... ] }   (top 5)

GET /api/batches/admin-stats
→ 200 { "totalBatches": 40, "openBatches": 15, "totalKg": 20000, "soldKg": 8000,
        "chart": [ { "label": "Aug", "value": 6 }, { "label": "Sep", "value": 0 }, ... ] }
   (batches created per month, last 6 months, zero-filled)
```

### Orders — `/api/orders`

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| GET | `/api/orders?buyerEmail=&operatorEmail=&batchId=&status=&limit=` | `200 Order[]` (newest first) | — |
| GET | `/api/orders/tran/:tranId` | `200 Order` | `404` |
| POST | `/api/orders` | `201 {order, paymentUrl}` | `400`, `404`, `502`, `503` |
| PUT | `/api/orders/:id/cancel` | `200 {order}` | `400`, `403`, `404` |
| PUT | `/api/orders/:id/confirm` | `200 {order}` | `400`, `404`, `502` |
| GET | `/api/orders/stats?buyerEmail=` | `200 {totalOrders, pendingOrders, confirmedOrders, totalSpent, chart}` | — |
| GET | `/api/orders/operator-stats?operatorEmail=` | `200 {totalOrders, buyers, paidRevenue, chart}` | — |
| GET | `/api/orders/admin-stats` | `200 {totalOrders, paidOrders, revenue, chart}` | — |

```
POST /api/orders
{ "batchId": "666a...", "buyerName": "Karim", "buyerEmail": "karim@example.com",
  "buyerPhone": "01700000000", "deliveryDistrict": "Dhaka",
  "deliveryAddress": "House 12, Road 5", "quantityKg": 10 }
→ 201 { "order": { "_id": "666b...", "status": "pending",
                   "paymentStatus": "unpaid", "totalAmount": 480, ... },
        "paymentUrl": "https://sandbox.sslcommerz.com/gwprocess/v4/api.php?..." }
   validation (server-side): batch open? in stock? harvest date not passed?
   whole-number kg >= minOrderKg and <= availableKg? delivery details present?
   totalAmount = quantityKg * pricePerKg + deliveryCharge (never trusted from client)
→ 404 { "error": "Batch not found." }
→ 400 { "error": "This batch is no longer open for pre-orders." }
→ 400 { "error": "This batch is sold out." }
→ 400 { "error": "The harvest date has passed." }
→ 400 { "error": "Quantity must be a whole number." } / "Minimum order is 5 kg." / "Only 3 kg is available."
→ 400 { "error": "Please fill in all delivery details." }
→ 503 { "error": "The payment gateway is not configured yet." }
→ 502 { "error": "Payment gateway error: ..." }

PUT /api/orders/:id/cancel          body: { "buyerEmail": "karim@example.com" }
→ 200 { "order": { ... "status": "cancelled" } }     (pending + unpaid only; stock untouched)
→ 403 { "error": "You are not allowed to cancel this order." }
→ 400 { "error": "Only unpaid pending orders can be cancelled." }

PUT /api/orders/:id/confirm         body: { "valId": "..." }   (from the SSLCommerz return URL)
→ 200 { "order": { ... "status": "confirmed", "paymentStatus": "paid" } }
   valid   → payments row (VALID) + order confirmed/paid + batch.availableKg -= quantityKg
   already paid → idempotent 200
   invalid → payments row (FAILED) + order failed → 400 { "error": "Payment validation failed." }
   no stock → payments row (FAILED) + order failed → 400 { "error": "Not enough stock left for this order." }
→ 400 { "error": "Missing payment validation id." }
→ 502 { "error": "Could not verify the payment with SSLCommerz." }

GET /api/orders/stats?buyerEmail=karim@example.com
→ 200 { "totalOrders": 7, "pendingOrders": 1, "confirmedOrders": 4,
        "totalSpent": 2450,
        "chart": [ { "label": "Aug", "value": 800 }, { "label": "Sep", "value": 0 }, ... ] }
   (amount spent per month, last 6 months, paid orders only, zero-filled)
```

### Payments — `/api/payment` and `/api/payments`

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| POST | `/api/payment/init` | `200 {paymentUrl}` | `400`, `502`, `503` |
| POST | `/api/payment/validate` | `200 {valid: boolean}` | `400`, `502`, `503` |
| POST | `/api/payment/record` | `200 {success: true, order}` | `400`, `404` |
| GET | `/api/payments?buyerEmail=&operatorEmail=&tranId=&limit=` | `200 Payment[]` (newest first) | — |

```
POST /api/payment/init
{ "tranId": "KH1735...123", "totalAmount": 480, "productCategory": "Vegetable",
  "customer": { "name": "Karim", "email": "karim@example.com",
                "phone": "01700000000", "address": "House 12, Road 5", "city": "Dhaka" },
  "successUrl": "http://localhost:3000/payment/success?tranId=...",
  "failUrl": "http://localhost:3000/payment/fail?tranId=...",
  "cancelUrl": "http://localhost:3000/payment/cancel?tranId=...",
  "valueA": "666b..." }
→ 200 { "paymentUrl": "https://sandbox.sslcommerz.com/gwprocess/v4/api.php?..." }
→ 503 { "error": "The payment gateway is not configured yet." }   (no store credentials)
→ 502 { "error": "Payment gateway error: ..." }

POST /api/payment/record            (client fail/cancel pages)
{ "tranId": "KH1735...123", "status": "CANCELLED" }
→ 200 { "success": true, "order": { ... "status": "failed" } }   (paymentStatus stays unpaid)
→ 404 { "error": "Order not found." }
```

### AI — `/api/ai`

```
POST /api/ai/chat
{ "messages": [ { "role": "user", "content": "Do you have tomatoes under 50 taka?" } ] }
→ 200 { "reply": "The open tomato batch under ৳50/kg is from Cumilla — ৳42/kg." }

POST /api/ai/description
{ "crop": "Tomato", "district": "Cumilla", "quality": "Grade A, hand-picked",
  "keywords": ["fresh", "pesticide-free"] }
→ 200 { "description": "Hand-picked Grade A tomatoes from the farms of Cumilla, ..." }
```

### Error responses

| Status | Meaning |
| --- | --- |
| `400` | Invalid request / business-rule violation (message explains which) |
| `403` | Not the owner of the resource |
| `404` | Resource not found |
| `429` | Gemini free-tier quota reached — retry later |
| `502` | Upstream failure (Gemini or SSLCommerz) — retry later |
| `503` | Feature not configured (`GEMINI_API_KEY` or SSLCommerz credentials missing) |

## The AI feature

The two AI endpoints power the client's **Harvest Assistant** chatbot and **AI batch description writer** (`modules/ai/{gemini,service,controller,route}.js`):

- **Harvest Assistant** (`POST /api/ai/chat`) — the client sends the chat messages; the server builds a system instruction that scopes the model to KrishiHaat topics (crops, harvest batches, ordering, delivery, payments, farming), keeps answers concise and friendly, and forbids inventing batch details.
- **AI batch description writer** (`POST /api/ai/description`) — the client sends `crop`, `district` and optional `quality`/`keywords`; the server prompts Gemini (acting as a KrishiHaat marketing copywriter) and returns only the description text.

Key security and accuracy points:

- **The Google Gemini API key lives only on this server** (in the server's `.env`, read via `process.env.GEMINI_API_KEY`). The client never receives it and only calls these endpoints.
- **Real open batches from the database are injected into the chat prompt**: before each chat call the server queries the `batches` collection for up to 10 newest `{ status: "open", availableKg: { $gt: 0 } }` batches and appends them as a numbered list under *"Current open harvest batches on KrishiHaat (use these for recommendations)"*. The model can therefore only recommend batches that actually exist. If the database is down, the chat still works with an empty batch list.
- Requests to Gemini use `gemini-2.0-flash` with `temperature: 0.7` and `maxOutputTokens: 1024`, and quota/key problems are mapped to clear JSON errors (429/503) for the client to display.
