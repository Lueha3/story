import { isOwner, unauthorized } from "@/lib/auth";
import { kstMidnight } from "@/lib/stories";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Sets (or clears) the timer of many stories at once.
// Body: { "ids": ["..."], "timer": 0 | 1 | 2 | null }   0 = tonight's midnight, 1 = tomorrow's, 2 = the day after's
export async function POST(req: Request) {
  if (!isOwner(req)) return unauthorized(req);
  let body: { ids?: unknown; timer?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "요청 형식이 맞지 않아요." }, { status: 400 });
  }
  const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === "string") : [];
  const t = body.timer;
  if (!ids.length) return Response.json({ error: "선택한 상품이 없어요." }, { status: 400 });
  if (ids.length > 500) return Response.json({ error: "한 번에 500개까지 할 수 있어요." }, { status: 400 });
  if (t !== null && t !== 0 && t !== 1 && t !== 2) return Response.json({ error: "없는 시간이에요." }, { status: 400 });
  const hideAt = t === null ? null : kstMidnight(t);
  const store = await getStore();
  let saved = 0;
  for (const id of ids) {
    if (await store.updateStory(id, { hideAt })) saved += 1;
  }
  return Response.json({ saved, hideAt });
}
