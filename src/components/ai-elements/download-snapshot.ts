/** Only bytes already in the message are downloadable. Never resolve a path or fetch a URL. */
export function downloadSnapshot(label: string, data: { image: string } | { text: string }) {
  const anchor = document.createElement("a");
  let name = label.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, "").trim() || "attachment";
  if ("image" in data) {
    const mime = /^data:image\/(png|jpeg|gif|webp);base64,/i.exec(data.image)?.[1]?.toLowerCase();
    if (!mime) return;
    if (!(mime === "jpeg" ? /\.jpe?g$/i.test(name) : name.toLowerCase().endsWith("." + mime))) name += "." + mime;
    anchor.href = data.image;
  } else {
    anchor.href = URL.createObjectURL(new Blob([data.text], { type: "text/plain;charset=utf-8" }));
  }
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  if ("text" in data) setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
