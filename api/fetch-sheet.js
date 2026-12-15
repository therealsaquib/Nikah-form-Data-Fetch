const { fetchSheetCsvText } = require("../lib/fetch_sheet_core");

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (_) {
      body = {};
    }
  }
  const sheetUrl = body && typeof body.sheet_url === "string" ? body.sheet_url : "";
  const result = await fetchSheetCsvText(sheetUrl);
  return res.status(result.status).json(
    result.ok ? { ok: true, csv_text: result.csv_text } : { ok: false, error: result.error }
  );
};
