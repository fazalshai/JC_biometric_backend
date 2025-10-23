import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";

dotenv.config();
const app = express();

// === Middleware ===
app.use(cors());
app.use(express.json({ limit: "1mb" }));

// === Config ===
const PORT = process.env.PORT || 3100;
const JWT_SECRET = process.env.JWT_SECRET || "secret123";
const DEVICE_KEY = process.env.DEVICE_KEY || "esp32-key-123";

/* ------------------ MongoDB ------------------ */
await mongoose.connect(process.env.MONGO_URI);
console.log("[DB] Connected");

/* ------------------ Schemas ------------------ */
const LogSchema = new mongoose.Schema({
  userId: Number,
  direction: String,
  date: String,
  time: String,
  lab: String,
  ts: { type: Date, default: () => new Date() }
});

const MapSchema = new mongoose.Schema({
  userId: Number,
  name: String
});

const Log = mongoose.model("Log", LogSchema);
const IdMap = mongoose.model("IdMap", MapSchema);

/* ------------------ Middleware ------------------ */
function auth(req, res, next) {
  const token = (req.headers.authorization || "").split(" ")[1];
  if (!token) return res.status(401).json({ error: "No token" });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: "Bad token" });
  }
}

function authDevice(req, res, next) {
  if (req.headers["x-device-key"] !== DEVICE_KEY) {
    return res.status(401).json({ error: "Bad device key" });
  }
  next();
}

/* ------------------ Routes ------------------ */

// Health check
app.get("/", (_, res) => res.send("Fingerprint backend running ✅"));

/* ---------- Admin Login ---------- */
app.post("/api/login", (req, res) => {
  const { username, password } = req.body;
  if (username === "jc318" && password === "jc318") {
    const token = jwt.sign({ user: "admin" }, JWT_SECRET, { expiresIn: "7d" });
    return res.json({ token });
  }
  return res.status(401).json({ error: "Invalid credentials" });
});

/* ---------- ESP32 → Send Log ---------- */
app.post("/api/logs", authDevice, async (req, res) => {
  try {
    const { userId, direction, date, time, lab } = req.body;
    if (!userId || !direction)
      return res.status(400).json({ error: "Missing fields" });

    await Log.create({ userId, direction, date, time, lab });
    console.log(`[NEW LOG] User ${userId} → ${direction} (${lab})`);
    res.json({ ok: true });
  } catch (e) {
    console.error("[ERROR] /api/logs", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ---------- Admin → Fetch Logs ---------- */
// Optional query param: ?lab=318_LAB
app.get("/api/logs", auth, async (req, res) => {
  try {
    const { lab } = req.query;
    const query = lab ? { lab } : {};

    const logs = await Log.find(query).sort({ ts: -1 }).lean();
    const maps = await IdMap.find({}).lean();
    const nameById = new Map(maps.map(m => [m.userId, m.name]));

    const rows = logs.map((r, i) => ({
      _id: r._id, // ✅ Include MongoDB ID for deletion
      index: i + 1,
      userId: r.userId,
      name: nameById.get(r.userId) || "",
      date: r.date,
      time: r.time,
      direction: r.direction,
      lab: r.lab
    }));

    res.json(rows);
  } catch (e) {
    console.error("[ERROR] /api/logs", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ---------- Admin → Map ID to Name ---------- */
app.post("/api/map", auth, async (req, res) => {
  try {
    const { userId, name } = req.body;
    if (!userId) return res.status(400).json({ error: "userId required" });

    if (!name || !name.trim()) {
      await IdMap.deleteOne({ userId });
      return res.json({ ok: true });
    }

    const doc = await IdMap.findOneAndUpdate(
      { userId },
      { name: name.trim() },
      { upsert: true, new: true }
    );

    res.json({ ok: true, map: doc });
  } catch (e) {
    console.error("[ERROR] /api/map", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ---------- Admin → Delete a specific log ---------- */
app.delete("/api/logs/:id", auth, async (req, res) => {
  try {
    const { id } = req.params;
    console.log("[DELETE] Log ID:", id);
    const deleted = await Log.findByIdAndDelete(id);
    if (!deleted) return res.status(404).json({ error: "Log not found" });
    res.json({ ok: true });
  } catch (e) {
    console.error("[ERROR] /api/logs/:id", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ---------- Admin → Fetch ID map ---------- */
app.get("/api/map", auth, async (_, res) => {
  try {
    const data = await IdMap.find({}).lean();
    res.json(data);
  } catch (e) {
    console.error("[ERROR] /api/map", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ------------------ Server Start ------------------ */
app.listen(PORT, () => console.log(`[API] Running → http://0.0.0.0:${PORT}`));
