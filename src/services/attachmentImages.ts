const attachmentLimit = 5 * 1024 * 1024;

export function clipboardImages(data: DataTransfer) {
  const files = Array.from(data.items)
    .filter(item => item.kind === "file" && item.type.startsWith("image/"))
    .map(item => item.getAsFile()).filter((file): file is File => !!file);
  return files.length ? files : Array.from(data.files).filter(file => file.type.startsWith("image/"));
}

function encode(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.size) resolve(blob);
      else reject(new Error("Couldn’t optimize this image."));
    }, type, 0.92);
  });
}

async function optimizeImage(file: File) {
  const source = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement("canvas");
  try {
    image.src = source;
    await image.decode().catch(() => { throw new Error("Couldn’t decode this image."); });
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error("Couldn’t decode this image.");
    // Bound the working canvas even for very large screenshots and camera photos.
    let scale = Math.min(1, 7680 / Math.max(width, height), Math.sqrt(16_000_000 / (width * height)));
    let type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
    for (;;) {
      canvas.width = Math.max(1, Math.floor(width * scale));
      canvas.height = Math.max(1, Math.floor(height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Couldn’t prepare this image.");
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      let blob = await encode(canvas, type);
      // Prefer lossless screenshots, then try WebP before reducing resolution.
      // WebViews without WebP encoding return PNG, which also preserves alpha.
      if (blob.size > attachmentLimit && type === "image/png") {
        type = "image/webp";
        blob = await encode(canvas, type);
      }
      if (blob.size <= attachmentLimit) return blob;
      if (canvas.width === 1 && canvas.height === 1) throw new Error("Couldn’t optimize this image.");
      scale *= Math.min(0.9, Math.sqrt(attachmentLimit / blob.size) * 0.95);
    }
  } finally {
    canvas.width = canvas.height = 0;
    image.removeAttribute("src");
    URL.revokeObjectURL(source);
  }
}

export async function readAttachmentImage(file: File) {
  if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type)) {
    throw new Error("Choose a PNG, JPEG, GIF, or WebP image.");
  }
  const blob = file.size > attachmentLimit ? await optimizeImage(file) : file;
  const name = blob.type === file.type ? file.name : `${file.name.replace(/\.[^.]+$/, "")}.${blob.type.slice(6)}`;
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Unable to read this image."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
  return { name, url };
}
