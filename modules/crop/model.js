// Crop document — the produce catalogue shown in the client's crop grid.
// `name` is unique so two operators cannot list the same crop twice, and
// `isActive` lets an operator retire a crop without deleting it (batches
// that already reference it keep working).
import mongoose from "mongoose";

// The official category vocabulary — the client's filter chips use it too.
export const CROP_CATEGORIES = [
  "Fruit",
  "Vegetable",
  "Rice & Grain",
  "Fish",
  "Honey & Dairy",
  "Spice",
];

const cropSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true },
    category: { type: String, required: true, enum: CROP_CATEGORIES },
    image: { type: String, default: "" },
    season: { type: String, default: "" },
    description: { type: String, default: "" },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true } // adds createdAt / updatedAt
);

// Collection name is pinned to `crops` to match the seed data.
export default mongoose.model("Crop", cropSchema, "crops");
