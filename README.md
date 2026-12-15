# Marriage Proposal Form Printer

A lightweight local web application (Flask + vanilla HTML/CSS/JS) that fetches Google Form responses directly from a Google Sheet link, caches them locally for offline use, and prints clean single-page A4 **Marriage Proposal Form (rishta biodata)** pages tailored to either a **Groom Profile** or **Bride Profile**.

## Project Structure

```text
P&S/
├── app.py                  # Flask backend (local server mode)
├── build.py                # Static + serverless bundle generator (outputs ./dist)
├── vercel.json             # Vercel build & static + /api/fetch-sheet config
├── netlify.toml            # Netlify build, redirects & functions config
├── api/fetch-sheet.js      # Vercel serverless proxy for Google Sheets CSV
├── netlify/functions/
│   └── fetch-sheet.js      # Netlify serverless proxy for Google Sheets CSV
├── lib/fetch_sheet_core.js # Shared Google Sheet CSV URL builder & fetcher
├── requirements.txt        # Python dependencies for local Flask mode
├── config.json             # Local settings & defaults (seeded into dist/data/)
├── data_cache.json         # Local cache of last fetched sheet (seeded into dist/data/)
├── templates/
│   ├── index.html          # Main dashboard template
│   └── print.html          # Print-ready A4 Marriage Proposal Form template
└── static/
    ├── style.css           # Green & white UI theme + compact A4 @media print layout
    ├── app.js              # Dashboard UI, filters & dual local/cloud backend logic
    ├── print.js            # Print options panel, live preview & A4 auto-scale
    ├── proposal_engine.js  # Client-side CSV, gender, filter & section engine (cloud build)
    └── static_backend.js   # localStorage persistence & /api/fetch-sheet bridge (cloud build)
```

## Key Features

- **Gender-Aware Records**:
  - Auto-detects each record as **Male** or **Female** from a gender/form-type column (e.g., *Gender*, *Sex*, *Profile for*, *Select Form Type*) or infers it from which gender-specific column group (*Groom ...* vs *Bride ...*) is filled.
  - Settings allow mapping the exact gender column and custom Male/Female value labels (saved in `config.json`).
  - Displays normalized gender badges in the table and hides empty cells and opposite-gender fields.
- **Clean Single-Page A4 Proposal Printout**:
  - Prints **Marriage Proposal Form** with **Groom Profile** or **Bride Profile** subtitle.
  - Automatically omits empty fields (no blank rows or `"N/A"`) and groups filled fields into sections (**Personal Details**, **Education & Occupation**, **Family Details**, **Religious/Sect Details**, **Contact Details**, **Partner Preferences**).
  - Shows **one top-right passport photo box** (with placeholder & manual upload fallback, or hidden if *Print photo* is off) and a simple footer with a signature line and date.
  - Compact two-column field grid (`10.5pt` stepping down automatically to `9pt` if needed to fit on one A4 page, with clean section breaks if multi-page).
- **Dashboard Filters & Multi-Select**:
  - **All | Male | Female** tabs with live counts.
  - Auto-generated filters from sheet columns (**Age range**, **City/Location**, **Education**, **Occupation**, **Marital Status**, **Sect/Maslak**) combined with global search (`AND` logic), **Clear filters**, `Showing X of Y records` count, and `localStorage` persistence.
  - Row checkboxes + **Print Selected** button for batch printing multiple proposals, one per A4 page.
- **Live Print Options Panel**:
  - Toggle **Print photo**, **Hide contact details** (privacy mode), **Hide family / monthly income**, and individual section/field checkboxes with instant live preview.
  - Remembers your choices as defaults in `config.json`.

## 1. Installing Python & Dependencies

1. Download and install **Python 3** (3.10 or newer recommended) from [python.org](https://www.python.org/downloads/).
   - On Windows, check **"Add Python to PATH"** during installation.
2. Open a terminal/PowerShell in this project folder and install the dependencies:
   ```bash
   pip install -r requirements.txt
   ```

## 2. Running the App

Start the server with one command:

```bash
python app.py
```

Then open your browser and go to:

```text
http://localhost:5000
```

## 3. How to Share Your Google Sheet

For the app to read responses without logging in, your Google Sheet must be publicly readable via link:

1. Open your Google Form's linked **Google Sheet**.
2. Click the **Share** button (top-right).
3. Under **General access**, change **Restricted** to **Anyone with the link** (role: **Viewer**).
4. Click **Copy link**.
5. In the app, click **Settings**, paste the link into **Google Sheet Link**, and click **Save & Fetch**.

*(Alternatively, you can use **File → Share → Publish to web** and paste the published link.)*

## 4. How to Set Photo-Upload Permissions in Google Form

When a Google Form has a **File upload** question, Google saves uploaded photos into a folder in your Google Drive and writes the Drive file links into the Google Sheet.

To display those photos automatically in the app and on the printed proposal:

1. Open the Google Form in edit mode and go to the **Responses** tab (or open the **File upload** question and click **View folder**).
2. Open the linked Google Drive upload folder (usually named `<Your Form Name> (File responses)`).
3. Right-click the folder (or the sub-folder containing the uploaded photos) and click **Share**.
4. Under **General access**, set it to **Anyone with the link** → **Viewer**.
5. Return to **Marriage Proposal Form Printer** and click **Refresh Data**.

> **Note:** If a photo is still private or cannot load (or if you are offline), the app shows a placeholder box and an **Upload photo** button in both the View dialog and the Print Preview so you can select an image from your computer right before printing.

## 5. Offline Usage & Privacy

- All data stays on your local machine (`config.json` and `data_cache.json`).
- After the first successful **Refresh Data**, all records remain available offline.
- Use **Settings** to customize the header line (e.g., *Bismillah ir-Rahman ir-Rahim*), organisation/desk name, logo, photo columns, and gender mapping.
- Use the **Print Options** panel before printing to hide contact details or family income for privacy.

## 6. Deploying to Vercel or Netlify

Because Vercel and Netlify host serverless/static sites (where the project filesystem is read-only and Netlify does not run Python Flask), the repo includes a zero-dependency static + serverless build via `build.py`:

- **Build command**: `python3 build.py || python build.py` (generates `dist/`).
- **Live Sheet refresh**: handled by `/api/fetch-sheet` using Node.js serverless functions (`api/fetch-sheet.js` on Vercel, `netlify/functions/fetch-sheet.js` on Netlify).
- **Persistence**: settings, cached sheet records, and print options are seeded from `dist/data/*.json` and saved in your browser's `localStorage`.

### Deploy to Vercel
1. Push the repository to GitHub (or run `vercel --prod` in this folder).
2. Vercel automatically reads [vercel.json](file:///c:/Users/DELL/OneDrive/Desktop/P&S/vercel.json), runs `build.py`, publishes `dist/`, and mounts `/api/fetch-sheet`.

### Deploy to Netlify
1. **Check the data before deploying.** `build.py` copies `config.json` and `data_cache.json` into the published `dist/data/` folder. These local files are ignored by Git; if they are absent in the deployment checkout, the build uses empty/default data. A private GitHub repository does not make the deployed website private.
2. **Push the project to GitHub.** Create a repository and push the branch you want Netlify to deploy.
3. **Import the repository into Netlify.** In the Netlify dashboard, choose **Add new site** → **Import an existing project** → **GitHub**, authorize access if prompted, then select the repository and branch.
4. **Confirm the build settings.** Netlify should read these from [`netlify.toml`](./netlify.toml):
   - Build command: `python3 build.py || python build.py`
   - Publish directory: `dist`
   - Functions directory: `netlify/functions`
   Keep these values if Netlify asks you to review the settings.
5. **Deploy the site.** Choose **Deploy site** and wait for the build and deploy to finish. Netlify runs `build.py`, publishes `dist/`, and routes `/api/fetch-sheet` to `/.netlify/functions/fetch-sheet`.
6. **Test the deployed app.** Open the Netlify site URL, configure the Google Sheet under **Settings**, click **Save & Fetch**, and confirm records load. The sheet must be readable by link for live refresh to work.
7. **Deploy updates.** Push changes to the connected branch; Netlify will build and publish them automatically.

To deploy with the Netlify CLI instead, install and log in to the CLI, link the project with `netlify link`, then run `netlify deploy --build --prod` from the project folder.
