import type { InventoryContext } from "@/lib/inventory-client";

// Product photos: shrink in the browser, upload, and build the address to show them.

const MAX_SIDE = 900;
const MAX_BYTES = 1024 * 1024;

/** Where an <img> can load the photo from, or "" when the product has none. */
export function productImageUrl(businessId: string | undefined, product: { id: string; imageVersion?: string | null }): string {
  if (!businessId || !product.imageVersion) return "";
  return "/api/inventory/products/" + encodeURIComponent(product.id) + "/image?businessId=" +
    encodeURIComponent(businessId) + "&v=" + encodeURIComponent(product.imageVersion);
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/**
 * Phone photos are several megabytes. This redraws the picture no larger than
 * 900 pixels on its long side as a JPEG, which is plenty for a product tile,
 * and lowers the quality until it is under 1 MB.
 */
export async function shrinkPhoto(file: File): Promise<Blob> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Choose a PNG, JPEG or WebP picture.");
  if (file.size > 20 * 1024 * 1024) throw new Error("That picture is larger than 20 MB. Choose a smaller one.");
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("That file could not be read as a picture."); }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const pen = canvas.getContext("2d");
    if (!pen) throw new Error("This browser cannot prepare pictures for upload.");
    // JPEG has no transparency; a white background beats the default black.
    pen.fillStyle = "#FFFFFF";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.55, 0.4]) {
      const blob = await toJpeg(canvas, quality);
      if (blob && blob.size <= MAX_BYTES) return blob;
    }
    throw new Error("That picture could not be made small enough. Try another one.");
  } finally { bitmap.close(); }
}

async function messageFrom(response: Response, fallback: string): Promise<string> {
  const data: unknown = await response.json().catch(() => null);
  const message = data && typeof data === "object" && "message" in data ? (data as { message: unknown }).message : null;
  return typeof message === "string" ? message : Array.isArray(message) ? message.join(", ") : fallback;
}

function imageEndpoint(context: Pick<InventoryContext, "businessId" | "branchId">, productId: string): string {
  return "/api/inventory/products/" + encodeURIComponent(productId) + "/image?" +
    new URLSearchParams({ businessId: context.businessId, branchId: context.branchId }).toString();
}

export async function uploadProductPhoto(
  context: Pick<InventoryContext, "businessId" | "branchId">, productId: string, file: File,
): Promise<string> {
  const photo = await shrinkPhoto(file);
  const body = new FormData();
  body.append("file", photo, "product.jpg");
  let response: Response;
  try { response = await fetch(imageEndpoint(context, productId), { method: "POST", body, credentials: "same-origin" }); }
  catch { throw new Error("Could not reach KASSA. Check your connection and try again."); }
  if (!response.ok) throw new Error(await messageFrom(response, "The photo could not be saved."));
  const saved = await response.json() as { imageVersion: string };
  return saved.imageVersion;
}

export async function removeProductPhoto(context: Pick<InventoryContext, "businessId" | "branchId">, productId: string): Promise<void> {
  let response: Response;
  try { response = await fetch(imageEndpoint(context, productId), { method: "DELETE", credentials: "same-origin" }); }
  catch { throw new Error("Could not reach KASSA. Check your connection and try again."); }
  if (!response.ok) throw new Error(await messageFrom(response, "The photo could not be removed."));
}
