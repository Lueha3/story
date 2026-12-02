import { isOwner, unauthorized } from "@/lib/auth";
import { orderByLibrary } from "@/lib/order";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const isJpeg = (v: unknown): v is string => typeof v === "string" && v.length > 100 && v.length < 1_500_000 && /^[A-Za-z0-9+/=]+$/.test(v.slice(0, 200)) && v.startsWith("/9j/");

// Reads screenshots of the phone's photo library and says in which order the picked photos appear there.
// Nothing is saved. Body: { "captures": ["<base64 jpeg>", ...], "photos": ["<base64 jpeg>", ...] }
export async function POST(req: Request) {
  if (!isOwner(req)) return unauthorized(req);
  let body: { captures?: unknown; photos?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "요청 형식이 맞지 않아요." }, { status: 400 });
  }
  const captures = Array.isArray(body.captures) ? body.captures.filter(isJpeg) : [];
  const photos = Array.isArray(body.photos) ? body.photos : [];
  if (!captures.length || !photos.length) return Response.json({ error: "사진첩 캡처와 사진이 모두 있어야 해요." }, { status: 400 });
  if (!photos.every(isJpeg)) return Response.json({ error: "사진을 읽지 못했어요. 다시 시도해 주세요." }, { status: 400 });
  if (captures.length > 12 || photos.length > 150) return Response.json({ error: "캡처는 12장, 사진은 150장까지 한 번에 대조할 수 있어요." }, { status: 400 });
  try {
    return Response.json(await orderByLibrary(captures, photos as string[]));
  } catch (err) {
    console.error("orderByLibrary failed", err);
    return Response.json({ error: err instanceof Error ? err.message : "대조하지 못했어요." }, { status: 500 });
  }
}
