#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <input.pdf> [output.pdf]" >&2
  exit 1
fi

INPUT_PDF="$1"
if [ ! -f "$INPUT_PDF" ]; then
  echo "ERROR: File not found: $INPUT_PDF" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

if [ -z "${CTBC_PDF_PASSWORD:-}" ] && [ -f "$REPO_ROOT/.env" ]; then
  CTBC_PDF_PASSWORD="$(grep -E '^CTBC_PDF_PASSWORD=' "$REPO_ROOT/.env" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
fi

BASENAME="$(basename "$INPUT_PDF" .pdf)"
OUTPUT_PDF="${2:-/tmp/${BASENAME}_unlocked.pdf}"

export INPUT_PDF OUTPUT_PDF CTBC_PDF_PASSWORD="${CTBC_PDF_PASSWORD:-}"

osascript -l JavaScript <<'EOF'
ObjC.import('Foundation');
ObjC.import('PDFKit');
ObjC.import('stdlib');

const env = $.NSProcessInfo.processInfo.environment;
const inPath = ObjC.unwrap(env.objectForKey('INPUT_PDF'));
const outPath = ObjC.unwrap(env.objectForKey('OUTPUT_PDF'));
const pwd = ObjC.unwrap(env.objectForKey('CTBC_PDF_PASSWORD')) || '';

const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(inPath));
if (!doc) {
  console.log('ERROR: Failed to open PDF: ' + inPath);
  $.exit(1);
}

if (!doc.isEncrypted && !doc.isLocked) {
  console.log('STATUS=ALREADY_UNENCRYPTED');
  console.log('PAGES=' + doc.pageCount);
  console.log('UNLOCKED_PATH=' + inPath);
  $.exit(0);
}

if (!pwd) {
  console.log('ERROR: PDF is encrypted but CTBC_PDF_PASSWORD is not set in .env or environment.');
  $.exit(2);
}

if (doc.isLocked && !doc.unlockWithPassword(pwd)) {
  console.log('ERROR: Failed to unlock PDF with configured password.');
  $.exit(3);
}

const newDoc = $.PDFDocument.alloc.init;
const count = doc.pageCount;
for (let i = 0; i < count; i++) {
  newDoc.insertPageAtIndex(doc.pageAtIndex(i), i);
}

if (!newDoc.writeToFile(outPath)) {
  console.log('ERROR: Failed to write unlocked PDF to ' + outPath);
  $.exit(4);
}

const verify = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(outPath));
if (!verify || verify.isEncrypted || verify.isLocked) {
  console.log('ERROR: Output PDF is still encrypted after rebuild.');
  $.exit(5);
}

console.log('STATUS=UNLOCKED');
console.log('PAGES=' + verify.pageCount);
console.log('UNLOCKED_PATH=' + outPath);
EOF
