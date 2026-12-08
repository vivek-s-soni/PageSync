# PageSync — DOCX Document Editing, Review & Section-Wise Comment Management

A full-stack web application for uploading Microsoft Word (`.docx`) documents, editing content with Track Changes and section-wise comments in **SuperDoc**, reviewing/accepting/rejecting revisions in **Preview** (Original / Markup / Final), and inspecting extracted OOXML files (`word/document.xml`, `word/comments.xml`, etc.) via **JSZip**.

---

## Tech Stack

- **Frontend:** React 18, Vite 6, JavaScript, CSS, Lucide Icons
- **DOCX Editor, Preview, Track Changes & Comments:** `superdoc` (`@2.36.0`)
- **Backend:** Node.js, Express.js, Multer, JSZip, UUID, `concurrently`

---

## Project Structure

```text
docx-review-app/
├── client/
│   ├── src/
│   │   ├── components/
│   │   │   ├── Dashboard.jsx        # Saved documents list, search, upload, delete confirmation
│   │   │   ├── DocumentCard.jsx     # Individual document card with actions
│   │   │   ├── DocumentEditor.jsx      # SuperDoc editor + section-wise comments + auto-save on navigation
│   │   │   ├── DocumentPreview.jsx     # SuperDoc review/preview (Original/Markup/Final) + Changes & Comments tabs
│   │   │   ├── SectionCommentsList.jsx # Shared section-wise comment threads (reply, resolve/reopen, delete)
│   │   │   └── XMLViewer.jsx           # Extracted OOXML file tree, syntax highlighting & comment summary
│   │   ├── utils/
│   │   │   ├── api.js                  # Safe Fetch API wrapper (prevents JSON parse crashes)
│   │   │   └── sectionComments.js      # Bookmark-first & heading-fallback section-wise comment grouping
│   │   ├── styles/
│   │   │   └── app.css
│   │   ├── App.jsx
│   │   └── main.jsx
│   └── vite.config.js
├── server/
│   ├── controllers/
│   │   └── documentController.js
│   ├── routes/
│   │   └── documentRoutes.js
│   ├── services/
│   │   └── documentService.js
│   ├── utils/
│   │   └── docxUtils.js
│   ├── package.json
│   └── server.js
├── saved-documents/                 # Auto-created persistent DOCX & XML storage
├── .env.example
├── package.json
└── README.md
```

---

## Setup & Running Locally

### 1. Install Dependencies

From the project root:

```bash
npm run install:all
```

(This installs dependencies for the root workspace, `server/`, and `client/`.)

### 2. Environment Configuration (Optional)

Copy `.env.example` to `.env` if you want to customize the server port or storage folder:

```bash
cp .env.example .env
```

Default settings:
- `PORT=5200`
- `STORAGE_DIR=./saved-documents`
- `MAX_FILE_SIZE_MB=50`
- `CLIENT_ORIGIN=http://localhost:5273`

### 3. Start Development Servers

Run both the Express backend (`http://localhost:5200`) and Vite React frontend (`http://localhost:5273`) concurrently:

```bash
npm run dev
```

Vite automatically proxies `/api/*` requests to `http://localhost:5200`.

### 4. Production Build (Optional)

```bash
npm run build
npm start
```

When `client/dist/` exists, Express serves the built frontend on `http://localhost:5200`.

---

## Where Documents Are Stored

Every uploaded document receives a unique UUID and its own persistent folder inside `saved-documents/` (automatically created on server startup and upload):

```text
saved-documents/
└── <document-uuid>/
    ├── original.docx      # Unmodified copy of the uploaded file
    ├── edited.docx        # Latest saved version (updated on every Save)
    ├── document.xml       # Top-level copy of word/document.xml
    ├── comments.xml       # Top-level copy of word/comments.xml (when comments exist)
    ├── metadata.json      # Document ID, filename, timestamps, size, status, commentCount, version
    └── xml/               # Full extracted OOXML archive tree (word/document.xml, word/styles.xml, etc.)
```

Because all files live on the server filesystem, documents, edits, and comments remain intact across browser refreshes, browser restarts, frontend restarts, and backend restarts.

---

## How DOCX Comments and XML Are Handled

1. **Upload:** Multer receives the `.docx` in memory. `validateDocxBuffer()` verifies the ZIP signature (`PK`) and confirms via JSZip that `word/document.xml` exists and is valid WordprocessingML. Both `original.docx` and `edited.docx` are written, and all `.xml` / `.rels` files are extracted.
2. **Editing & Commenting:** `DocumentEditor.jsx` mounts SuperDoc into dedicated empty DOM containers (`toolbarHostRef`, `editorHostRef`, `commentsHostRef`) to avoid React DOM conflicts, configures `ui.comments` (`panel: true`, `highlights: true`, `layout: 'sidebar'`) and `interaction.comments.level = 'resolve'`, and calls `superdoc.addCommentsList(commentsEl)` so comments appear in the right-hand sidebar and stay anchored to selected text.
3. **Saving:** Clicking **Save Changes** (or pressing `Ctrl+S`) calls `superdoc.export({ triggerDownload: false, commentsType: 'external' })`, which produces a real `.docx` `Blob` containing all text edits, comment anchors (`w:commentRangeStart`, `w:commentRangeEnd`, `w:commentReference` in `word/document.xml`), and comment threads (`word/comments.xml`). The backend atomically replaces `edited.docx`, re-extracts all XML files, and updates `metadata.json`.
4. **Reopening & Previewing:** Reopening in SuperDoc or previewing with `docx-preview` fetches `GET /api/documents/:id/file`, which always serves `edited.docx` with `Cache-Control: no-store`.
5. **XML Inspection:** `XMLViewer.jsx` fetches extracted OOXML files via `GET /api/documents/:id/xml` and `GET /api/documents/:id/xml/*`, parses comment summaries (ID, author, date, text) from `word/comments.xml`, and renders syntax-highlighted formatted or raw XML with Copy and Download actions.

---

## Backend API Endpoints

- `POST /api/documents/upload` — Upload and validate a `.docx` file
- `GET /api/documents` — List all saved documents
- `GET /api/documents/:id` — Get metadata for a document
- `GET /api/documents/:id/file` — Stream latest saved `edited.docx`
- `PUT /api/documents/:id/save` — Save edited `.docx` and re-extract XML
- `GET /api/documents/:id/download` — Download latest saved `edited.docx`
- `GET /api/documents/:id/xml` — List extracted XML files and parsed comments summary
- `GET /api/documents/:id/xml/*` — Fetch specific XML file content
- `GET /api/documents/:id/xml-download/*` — Download specific XML file
- `DELETE /api/documents/:id` — Delete document and its storage folder
