// The BetterAuth `user` collection, as seen by the admin feature.
// BetterAuth (Next.js) owns the writes; this model only reads accounts and
// flips `isVerified` for operators. `strict: false` keeps unknown BetterAuth
// fields (emailVerified, sessions, …) untouched.
import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, default: "" },
    email: { type: String, required: true },
    image: { type: String, default: null },
    role: { type: String, enum: ["user", "operator", "admin"], default: "user" },
    phone: { type: String, default: "" },
    district: { type: String, default: "" },
    address: { type: String, default: "" },
    farmName: { type: String, default: "" },
    isVerified: { type: Boolean, default: false },
    createdAt: { type: Date, default: null },
    updatedAt: { type: Date, default: null },
  },
  { collection: "user", strict: false }
);

// The collection is created by BetterAuth — never auto-index or migrate it.
export default mongoose.models.User || mongoose.model("User", userSchema);
