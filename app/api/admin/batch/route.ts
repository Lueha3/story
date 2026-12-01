import { isOwner, unauthorized } from "@/lib/auth";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * The last set of photos uploaded together, in the order they were picked. Each slot holds the story that
 * photo became: a new one, the story already there for a repeated photo, or null when the upload failed.
 * Links pasted in the same order are matched slot by slot, so one skipped photo cannot shift the rest.
 * Body: { "slots": ["id" | null, ...], "done": false }
 */
export async function POST(req: Request) {
  if (!isOwner(req)) return unauthorized(req);
  let body: { slots?: unknown; done?: unknown; total?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "요청 형식이 맞지 않아요." }, { status: 400 });
  }
  if (!Array.isArray(body.slots) || body.slots.length > 500) return Response.json({ error: "묶음 형식이 맞지 않아요." }, { status: 400 });
  const slots = body.slots.map((v) => (typeof v === "string" && /^[a-z0-9]{1,40}$/.test(v) ? v : null));
  const total = typeof body.total === "number" && body.total >= slots.length && body.total <= 500 ? body.total : slots.length;
  const batch = { at: new Date().toISOString(), slots, total, done: Boolean(body.done) };
  await (await getStore()).setSetting("batch", JSON.stringify(batch));
  return Response.json({ batch });
}
