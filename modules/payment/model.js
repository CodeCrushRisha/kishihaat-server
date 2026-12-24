// Payment attempt recorded against the SSLCommerz gateway.
// A record is written when a payment is validated (VALID) or rejected
// (FAILED), and when the client's fail/cancel page reports a terminal
// outcome (FAILED / CANCELLED). The `payments` collection is the audit
// trail behind the order's paymentStatus.
import mongoose from "mongoose";

const paymentSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true },
    batchId: { type: mongoose.Schema.Types.ObjectId, ref: "Batch", default: null },
    tranId: { type: String, required: true },
    valId: { type: String, default: "" },
    amount: { type: Number, default: 0 },
    currency: { type: String, default: "BDT" },
    status: { type: String, enum: ["VALID", "FAILED", "CANCELLED"], required: true },
    cardType: { type: String, default: "" },
    buyerEmail: { type: String, default: "" },
    operatorEmail: { type: String, default: "" },
    cropName: { type: String, default: "" },
  },
  { timestamps: true }
);

// Collection name is pinned to `payments`.
export default mongoose.model("Payment", paymentSchema, "payments");
