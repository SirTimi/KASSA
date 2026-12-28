// A small CSV reader and writer for spreadsheet uploads and reports.

/** Excel in some regions separates columns with ";" or a tab instead of ",". */
function delimiterOf(firstLine: string): string {
  const count = (mark: string) => firstLine.split(mark).length - 1;
  const options: [string, number][] = [[",", count(",")], [";", count(";")], ["\t", count("\t")]];
  return options.sort((a, b) => b[1] - a[1])[0][1] > 0 ? options[0][0] : ",";
}

/**
 * Reads CSV text into rows of cells. Handles quoted cells, doubled quotes,
 * commas and line breaks inside quotes, Windows line endings and the invisible
 * mark Excel puts at the start of "CSV UTF-8" files. Fully empty rows are dropped.
 */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const delimiter = delimiterOf(text.split(/\r?\n/, 1)[0] ?? "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index++; } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"' && cell === "") { quoted = true; continue; }
    if (char === delimiter) { row.push(cell); cell = ""; continue; }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(cell); cell = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
      continue;
    }
    cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  return rows;
}

/** One CSV cell. A leading =, +, - or @ is neutralised so a spreadsheet does not run it as a formula. */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function toCsv(rows: (string | number)[][]): string {
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
