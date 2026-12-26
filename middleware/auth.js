import { createHmac, timingSafeEqual } from "node:crypto";
import { connectDb } from "../lib/db.js";
import mongoose from "mongoose";

function getSecret() {
  return process.env.JWT_SECRET || process.env.BETTER_AUTH_SECRET || null;
}

export function signToken(payload, expiresInSec = 12 * 60 * 60) {
  const secret = getSecret();
  if (!secret) throw new Error("JWT_SECRET is not configured.");
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: now, exp: now + expiresInSec })
  ).toString("base64url");
  const data = `${header}.${body}`;
  const sig = createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyJwt(token) {
  const secret = getSecret();
  if (!secret || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;

  const expected = createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof claims.email !== "string" || !claims.email) return null;
    if (typeof claims.exp !== "number" || claims.exp < Date.now() / 1000) return null;
    return claims;
  } catch {
    return null;
  }
}

async function loadUser(email) {
  await connectDb();
  const db = mongoose.connection.db;
  // BetterAuth stores users in the "user" collection
  return db.collection("user").findOne({
    email: { $regex: `^${String(email).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
  });
}

export async function verifyToken(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
    const claims = token ? verifyJwt(token) : null;
    if (!claims) {
      return res.status(401).json({ error: "Unauthorized: missing or invalid token." });
    }

    const user = await loadUser(claims.email);
    if (!user) {
      return res.status(401).json({ error: "Unauthorized: account no longer exists." });
    }

    req.user = {
      id: String(user._id),
      email: user.email,
      name: typeof user.name === "string" ? user.name : "",
      role: user.role === "operator" || user.role === "admin" ? user.role : "user",
      isVerified: user.isVerified === true,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function verifyUser(req, res, next) {
  verifyToken(req, res, (err) => {
    if (err) return next(err);
    if (req.user?.role !== "user") {
      return res.status(403).json({ error: "Forbidden: this resource is for buyers." });
    }
    next();
  });
}

export function verifyOperator(req, res, next) {
  verifyToken(req, res, (err) => {
    if (err) return next(err);
    if (req.user?.role !== "operator") {
      return res.status(403).json({ error: "Forbidden: operators only." });
    }
    next();
  });
}

export function verifyAdmin(req, res, next) {
  verifyToken(req, res, (err) => {
    if (err) return next(err);
    if (req.user?.role !== "admin") {
      return res.status(403).json({ error: "Forbidden: admins only." });
    }
    next();
  });
}

export function requireVerifiedOperator(req, res, next) {
  if (!req.user || req.user.role !== "operator") {
    return res.status(403).json({ error: "Forbidden: operators only." });
  }
  if (!req.user.isVerified) {
    return res.status(403).json({
      error:
        "Your account is waiting for admin verification. You can create batches after you are verified.",
    });
  }
  next();
}