const express = require("express");
const path = require("path");
// node --watch server
const app = express();
const PORT = process.env.PORT || 3000;

// Serve static HTML, CSS, JS, and files from ./public
app.use(express.static(path.join(__dirname, "public")));
console.log("Serving static files from:", path.join(__dirname, "public"));

app.get("/k", (req, res) => {
  const filePathk = path.join(__dirname, "k", "k.html");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Disposition", "inline");
  res.sendFile(filePathk, (err) => {
    if (err && !res.headersSent) {
      res.status(404).send("Page not found.");
    }
  });
});
// Basic health / fallback check
app.get("/health", (req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
