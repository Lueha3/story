import { isOwner, unauthorized } from "@/lib/auth";
import { guessRevision } from "@/lib/revise";
import { cleanUrl, sniffImage } from "@/lib/stories";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BYTES = 25 * 1024 * 1024;

// "수정본 섞어 올리기": says whether one photo is already there, an edited version of a story, or new.
// Nothing is saved. Form fields: "file" (one image), optional "link" (the product link given for it).
export async function POST(req: Request) {
  if (!isOwner(req)) return unauthorized(req);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "이미지를 첨부해서 보내주세요." }, { status: 400 });
  }
  const f = form.get("file");
  if (!f || typeof f !== "object" || !("arrayBuffer" in f)) return Response.json({ error: "file 항목에 이미지가 없어요." }, { status: 400 });
  const buf = Buffer.from(await (f as File).arrayBuffer());
  if (buf.length > MAX_BYTES) return Response.json({ error: "이미지가 25MB보다 커요." }, { status: 400 });
  const type = sniffImage(buf);
  if (!type) return Response.json({ error: "JPEG, PNG, WebP 이미지만 받아요." }, { status: 400 });
  try {
    const link = cleanUrl(form.get("link"));
    return Response.json({ guess: await guessRevision(buf, type, link) });
  } catch (err) {
    console.error("guessRevision failed", err);
    return Response.json({ error: err instanceof Error ? err.message : "사진을 읽지 못했어요." }, { status: 500 });
  }
}
