/** Starts a browser download of a text or a binary file. The BOM lets Excel read Hindi in a CSV correctly. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadCsv(name: string, text: string): void {
  downloadBlob(name, new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" }));
}
