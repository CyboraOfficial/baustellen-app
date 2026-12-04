// Inhaltstyp für „Im Browser öffnen“.
// Die Vorschau läuft als blob:-URL im Ursprung der App. Dateien, die Skripte enthalten können
// (HTML, SVG, XML …), dürfen dort nie als aktive Seite geöffnet werden, sonst hätte ein Skript
// aus einer hochgeladenen Datei Zugriff auf die Anmeldung des Nutzers.

const SAFE_INLINE_TYPES = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".m4v": "video/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac"
};

// Werden als Quelltext angezeigt statt ausgeführt.
const TEXT_EXTENSIONS = new Set([
  ".txt", ".log", ".csv", ".json", ".md", ".ini", ".yaml", ".yml", ".sql",
  ".html", ".htm", ".xhtml", ".shtml", ".svg", ".xml", ".xsl", ".js", ".mjs", ".css", ".ts", ".eml"
]);

export const getFileExtension = (fileName) => {
  const name = String(fileName || "");
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
};

export const getSafeBrowserPreviewType = (fileName) => {
  const extension = getFileExtension(fileName);
  if (SAFE_INLINE_TYPES[extension]) return SAFE_INLINE_TYPES[extension];
  if (TEXT_EXTENSIONS.has(extension)) return "text/plain; charset=utf-8";
  // Alles andere lädt der Browser nur herunter.
  return "application/octet-stream";
};
