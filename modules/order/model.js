// Pre-order placed by a buyer for part of a harvest batch.
// Snapshot fields copied from the batch (image, harvestDate, operatorEmail,
// farmName, pricePerKg, deliveryCharge) are frozen at order time so later
// batch edits never rewrite history. `batchId` is a real ObjectId ref and
// identity comes from BetterAuth via `buyerEmail` (there is no userId).
import mongoose from "mongoose";

const orderSchema = new mongoose.Schema(
  {
    batchId: { type: mongoose.Schema.Types.ObjectId, ref: "Batch", required: true },
    batchTitle: { type: String, default: "" },
    cropName: { type: String, default: "" },
    image: { type: String, default: "" },
    harvestDate: { type: mongoose.Schema.Types.Mixed, default: null },
    operatorEmail: { type: String, default: "" },
    farmName: { type: String, default: "" },
    buyerName: { type: String, required: true },
    buyerEmail: { type: String, required: true },
    buyerPhone: { type: String, required: true },
    deliveryAddress: { type: String, required: true },
    deliveryDistrict: { type: String, required: true },
    quantityKg: { type: Number, required: true },
    pricePerKg: { type: Number, default: 0 },
    deliveryCharge: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true }, // always computed server-side
    status: {
      type: String,
      enum: ["pending", "confirmed", "dispatched", "delivered", "failed", "cancelled"],
      default: "pending",
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "paid", "refund_pending"],
      default: "unpaid",
    },
    tranId: { type: String, required: true, unique: true },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Collection name is pinned to `orders` to match the seed data.
export default mongoose.model("Order", orderSchema, "orders");
