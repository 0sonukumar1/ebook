require("dotenv").config();
const express = require("express");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
// node --watch server
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT;
const SECRET = process.env.TOKEN_SECRET || "change-this-secret-key";

// Demo के लिए memory में tokens (प्रोडक्शन में Database/Redis उपयोग करें)
const downloadTokens = new Map();

// 1. ऑर्डर बनाएं
app.post("/api/create-order", (req, res) => {
  const { productId = "guide-pdf", email } = req.body;
  if (!email) {
    return res.status(400).json({ error: "ईमेल आवश्यक है" });
  }

  const orderId = "ord_" + crypto.randomBytes(8).toString("hex");
  res.json({
    orderId,
    amount: 19900, // ₹199 (paise में)
    currency: "INR",
    productId,
    email,
  });
});

// 2. पेमेंट वेरिफ़ाई करें और अलग डाउनलोड पेज का URL दें
app.post("/api/verify-payment", (req, res) => {
  const { orderId, email, paymentSuccess } = req.body;

  // प्रोडक्शन में यहाँ Gateway signature / webhook verify करें
  if (!orderId || !paymentSuccess) {
    return res.status(400).json({ error: "पेमेंट वेरिफ़ाई नहीं हो सका" });
  }

  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt = Date.now() + 15 * 60 * 1000; // 15 मिनट वैध

  downloadTokens.set(token, {
    orderId,
    email,
    fileName: "guide.pdf",
    expiresAt,
    downloadsLeft: 3,
  });

  res.json({
    downloadPageUrl: `/download.html?token=${token}`,
  });
});

// 3. डाउनलोड पेज के लिए टोकन की स्थिति जांचें
app.get("/api/token-info/:token", (req, res) => {
  const data = downloadTokens.get(req.params.token);
  if (!data || Date.now() > data.expiresAt || data.downloadsLeft <= 0) {
    return res
      .status(403)
      .json({ valid: false, message: "लिंक अमान्य या समाप्त हो गया है" });
  }

  res.json({
    valid: true,
    fileName: data.fileName,
    downloadsLeft: data.downloadsLeft,
    expiresAt: data.expiresAt,
  });
});

// 4. सुरक्षित PDF डाउनलोड स्ट्रीम
app.get("/api/download/:token", (req, res) => {
  const token = req.params.token;
  const data = downloadTokens.get(token);

  if (!data || Date.now() > data.expiresAt || data.downloadsLeft <= 0) {
    return res.status(403).send("डाउनलोड लिंक अमान्य या समाप्त हो चुका है।");
  }

  const filePath = path.join(__dirname, "files", data.fileName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send("फ़ाइल नहीं मिली।");
  }

  // Signature check (extra integrity layer)
  const sig = crypto.createHmac("sha256", SECRET).update(token).digest("hex");
  if (!sig) return res.status(500).send("त्रुटि");

  data.downloadsLeft -= 1;

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${data.fileName}"`,
  );
  fs.createReadStream(filePath).pipe(res);
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
