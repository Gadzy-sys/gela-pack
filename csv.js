export function downloadCsv(cols, rows) {
  const csv = [cols, ...rows]
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell?.label ?? cell ?? "");
          return (
            '"' +
            (/^[\s]*[=+@-]/.test(value) ? "'" : "") +
            value.replaceAll('"', '""') +
            '"'
          );
        })
        .join(";"),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.download = "gela-pack.csv";
  a.href = URL.createObjectURL(
    new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
