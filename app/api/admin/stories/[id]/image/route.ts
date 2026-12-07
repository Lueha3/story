import { isOwner, unauthorized } from "@/lib/auth";
import { replaceImage, sniffImage } from "@/lib/stories";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 25 * 1024 * 1024;

// Replaces a story's picture. Form field: "file" (one image). The link, category, name and marks stay.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isOwner(req)) return unauthorized(req);
  const { id } = await ctx.params;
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
    return Response.json({ story: await replaceImage(id, buf, type) });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "사진을 바꾸지 못했어요." }, { status: 400 });
  }
}
