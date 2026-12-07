import { isOwner, unauthorized } from "@/lib/auth";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Puts the owner's check mark on many stories at once, or takes it off. Body: { "ids": ["..."], "marked": true | false }
// The mark is a private note for the admin page; visitors never see it.
export async function POST(req: Request) {
  if (!isOwner(req)) return unauthorized(req);
  let body: { ids?: unknown; marked?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "요청 형식이 맞지 않아요." }, { status: 400 });
  }
  const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === "string") : [];
  if (!ids.length) return Response.json({ error: "선택한 상품이 없어요." }, { status: 400 });
  if (ids.length > 500) return Response.json({ error: "한 번에 500개까지 할 수 있어요." }, { status: 400 });
  if (typeof body.marked !== "boolean") return Response.json({ error: "체크할지 풀지 정해주세요." }, { status: 400 });
  const store = await getStore();
  const base = Date.now();
  let saved = 0;
  for (let i = 0; i < ids.length; i += 1) {
    // one after another in time, so the check list keeps the order they were sent in
    const markedAt = body.marked ? new Date(base + i).toISOString() : null;
    if (await store.updateStory(ids[i], { markedAt })) saved += 1;
  }
  return Response.json({ saved });
}
