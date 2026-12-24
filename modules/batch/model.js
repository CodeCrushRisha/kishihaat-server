// Harvest batch — a lot of produce from one farm, pre-ordered per kg.
// `harvestDate` is a real Date (orders close on that day) and the operator
// is identified by `operatorEmail`: users live in BetterAuth's `user`
// collection, so there is no operatorId field anywhere in this API.
import mongoose from "mongoose";

const batchSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    cropId: { type: mongoose.Schema.Types.ObjectId, ref: "Crop", required: true },
    cropName: { type: String, required: true }, // copied from the crop at creation
    category: { type: String, default: "" }, // copied from the crop at creation
    description: { type: String, default: "" },
    image: { type: String, default: "" },
    district: { type: String, required: true },
    harvestDate: { type: Date, required: true },
    totalKg: { type: Number, required: true },
    availableKg: { type: Number, required: true }, // drops only after a validated payment
    pricePerKg: { type: Number, required: true },
    minOrderKg: { type: Number, default: 1 },
    deliveryCharge: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ["open", "dispatched", "delivered", "cancelled"],
      default: "open",
    },
    operatorEmail: { type: String, default: "" },
    operatorName: { type: String, default: "" }, // copied from the logged-in operator
    farmName: { type: String, default: "" },
  },
  { timestamps: true }
);

// Collection name is pinned to `batches` to match the seed data.
export default mongoose.model("Batch", batchSchema, "batches");
