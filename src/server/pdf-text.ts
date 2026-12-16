import { extractText, getDocumentProxy } from "unpdf";

export async function extractCvText(pdf: Buffer): Promise<{ text: string; warning?: string }> {
  try {
    const document = await getDocumentProxy(Uint8Array.from(pdf), { verbosity: 0, maxImageSize: 16_777_216 });
    try {
      const pages = Array.from({ length: Math.min(document.numPages, 20) }, (_, index) => index + 1);
      const { text } = await extractText(document, { mergePages: true, pages });
      if (!text.trim()) {
        return { text: "", warning: "This PDF has no selectable text. Upload a text-based PDF to give Codex context." };
      }
      return { text: text.trim().slice(0, 30_000) };
    } finally {
      await document.loadingTask.destroy();
    }
  } catch {
    return { text: "", warning: "Could not read the CV text. Try uploading an unlocked, text-based PDF." };
  }
}
