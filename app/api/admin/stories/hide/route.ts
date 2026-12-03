import { isOwner, unauthorized } from "@/lib/auth";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Hides many stories from the site at once, or shows them again. Body: { "ids": ["..."], "hidden": true | false }
// As when done one by one: a hidden story is no longer 대표, and hiding or showing by hand ends its timer.
export async function POST(req: Request) {
  if (!isOwner(req)) return unauthorized(req);
  let body: { ids?: unknown; hidden?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "요청 형식이 맞지 않아요." }, { status: 400 });
  }
  const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === "string") : [];
  if (!ids.length) return Response.json({ error: "선택한 상품이 없어요." }, { status: 400 });
  if (ids.length > 500) return Response.json({ error: "한 번에 500개까지 할 수 있어요." }, { status: 400 });
  if (typeof body.hidden !== "boolean") return Response.json({ error: "숨길지 보일지 정해주세요." }, { status: 400 });
  const hidden = body.hidden;
  const store = await getStore();
  let saved = 0;
  for (const id of ids) {
    if (await store.updateStory(id, { hidden, hideAt: null, ...(hidden ? { pinnedAt: null } : {}) })) saved += 1;
  }
  return Response.json({ saved });
}
