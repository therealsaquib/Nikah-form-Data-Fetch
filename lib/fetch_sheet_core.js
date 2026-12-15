/**
 * Shared Google Sheet CSV fetcher for Vercel & Netlify Node.js serverless functions.
 * Converts Google Sheet links to CSV export URLs and fetches CSV text server-side.
 */

function buildCsvExportUrl(sheetUrl) {
  if (!sheetUrl || typeof sheetUrl !== "string") {
    throw new Error("Please enter a Google Sheet link in Settings.");
  }
  const url = sheetUrl.trim();
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    throw new Error("Invalid URL. Please paste a full https:// Google Sheet link.");
  }

  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.host) {
    throw new Error("Invalid URL. Please paste a full https:// Google Sheet link.");
  }

  if (
    parsed.searchParams.get("format") === "csv" ||
    parsed.searchParams.get("output") === "csv" ||
    parsed.pathname.endsWith(".csv")
  ) {
    return url;
  }

  if (!parsed.hostname.includes("docs.google.com") || !parsed.pathname.includes("/spreadsheets/")) {
    throw new Error(
      "Link does not look like a Google Sheet URL. It should start with https://docs.google.com/spreadsheets/d/..."
    );
  }

  let gid = parsed.searchParams.get("gid");
  if (!gid && parsed.hash) {
    const fragMatch = parsed.hash.match(/gid=(\d+)/);
    if (fragMatch) gid = fragMatch[1];
  }

  const pubMatch = parsed.pathname.match(/\/spreadsheets\/d\/e\/([a-zA-Z0-9_-]+)/);
  if (pubMatch) {
    let exportUrl = `https://docs.google.com/spreadsheets/d/e/${pubMatch[1]}/pub?output=csv`;
    if (gid) exportUrl += `&gid=${gid}&single=true`;
    return exportUrl;
  }

  const sheetMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetMatch) {
    let exportUrl = `https://docs.google.com/spreadsheets/d/${sheetMatch[1]}/export?format=csv`;
    if (gid) exportUrl += `&gid=${gid}`;
    return exportUrl;
  }

  throw new Error(
    "Could not find a Google Sheet ID in that link. Please copy the full URL from your browser address bar or Share dialog."
  );
}

async function fetchSheetCsvText(sheetUrl) {
  let csvUrl;
  try {
    csvUrl = buildCsvExportUrl(sheetUrl);
  } catch (err) {
    return { ok: false, status: 400, error: err.message };
  }

  let resp;
  try {
    resp = await fetch(csvUrl, {
      redirect: "follow",
      headers: { "User-Agent": "ProposalFormPrinter/1.0" },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    if (err && err.name === "TimeoutError") {
      return {
        ok: false,
        status: 504,
        error: "Request timed out while contacting Google Sheets. Check your connection and try again.",
      };
    }
    return {
      ok: false,
      status: 502,
      error: `Could not connect to Google Sheets: ${err ? err.message : "Network error"}`,
    };
  }

  if (resp.status === 401 || resp.status === 403) {
    return {
      ok: false,
      status: 400,
      error: "Access denied by Google Sheets. Set the sheet to 'Anyone with the link can view' in Share settings.",
    };
  }
  if (resp.status === 404) {
    return {
      ok: false,
      status: 400,
      error: "Google Sheet not found (404). Please verify the sheet link in Settings.",
    };
  }
  if (resp.status >= 400) {
    return {
      ok: false,
      status: 400,
      error: `Google Sheets returned HTTP ${resp.status}.`,
    };
  }

  const text = await resp.text();
  const contentType = (resp.headers.get("content-type") || "").toLowerCase();
  const sample = text.trimStart().slice(0, 200).toLowerCase();
  if (contentType.includes("text/html") || sample.startsWith("<!doctype") || sample.startsWith("<html")) {
    return {
      ok: false,
      status: 400,
      error: "This sheet is private or requires Google login. Set it to 'Anyone with the link can view' (or Publish to web).",
    };
  }

  return { ok: true, status: 200, csv_text: text };
}

module.exports = { buildCsvExportUrl, fetchSheetCsvText };
