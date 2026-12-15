const { fetchSheetCsvText } = require("../../lib/fetch_sheet_core");

exports.handler = async function (event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: false, error: "Method not allowed" }),
    };
  }

  let body = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch (_) {
    body = {};
  }

  const sheetUrl = body && typeof body.sheet_url === "string" ? body.sheet_url : "";
  const result = await fetchSheetCsvText(sheetUrl);
  return {
    statusCode: result.status,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      result.ok ? { ok: true, csv_text: result.csv_text } : { ok: false, error: result.error }
    ),
  };
};
