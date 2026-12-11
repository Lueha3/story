import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { createHash } from "crypto";
import sharp from "sharp";
import { z } from "zod";
import { classifyStory, type Classification, type ImageType } from "./classify";
import { normalizeImage } from "./stories";
import { getStore } from "./store";
import { shownCategory, type Story } from "./types";

/**
 * "수정본 섞어 올리기": the owner picks photos that may be new stories or edited versions of stories already
 * in the app (same product, caption or elements changed, re-posted on Instagram). Nothing is saved here:
 * this only says, for one photo, which of three it is.
 * - same: the very same picture is already there
 * - rev: an edited version of an existing story (storyId)
 * - new: no story matches
 */
export interface RevisionGuess {
  kind: "same" | "rev" | "new";
  storyId: string | null;
  /** false = the AI was not certain; the owner must choose */
  sure: boolean;
  reason: string;
  itemName: string;
  priceText: string;
  /** what the AI read from the photo; sent back with the upload of a new story so it is not read twice */
  read: Classification | null;
}

const MAX_CANDIDATES = 6;

// Names read by the AI are short Korean phrases; a revised caption is often read slightly differently,
// so compare letter pairs rather than whole words.
function pairs(s: string): string[] {
  const t = s.replace(/\s+/g, "").toLowerCase();
  const out: string[] = [];
  for (let i = 0; i < t.length - 1; i += 1) out.push(t.slice(i, i + 2));
  if (t.length === 1) out.push(t);
  return out;
}
function similar(a: string, b: string): number {
  const pa = pairs(a);
  const pb = pairs(b);
  if (!pa.length || !pb.length) return 0;
  const left = pb.slice();
  let hit = 0;
  for (const p of pa) {
    const i = left.indexOf(p);
    if (i >= 0) {
      hit += 1;
      left.splice(i, 1);
    }
  }
  return (2 * hit) / (pa.length + pb.length);
}

const Compare = z.object({
  match: z.number().int().nullable(),
  identical: z.boolean(),
  sure: z.boolean(),
  reason: z.string(),
});

const SYSTEM = `You compare Instagram story images of a Korean fashion creator.
The first image is a NEW story. The others are EXISTING stories, labelled "Existing N".
The creator sometimes edits a story they already posted (changes the caption text, the price text, a sticker,
or swaps a small element) and posts it again. Decide whether the NEW story is such an edited version of one
of the existing stories.
- match: the N of the existing story the new one is a version of, or null when it is a different story.
  It must be the same product (same item, same colour) in essentially the same post layout. A different colour,
  a different product of the same type, or a clearly different photo shoot is NOT a match.
- identical: true only when the new image is the very same picture as the matched one (nothing changed).
- sure: false when two existing stories could both be the one, or you cannot tell whether it is the same product.
- reason: one short Korean sentence for the owner, saying what changed, e.g. "같은 상품, 가격 문구만 바뀌었어요." or
  "비슷하지만 색이 달라요."`;

async function thumb(buf: Buffer): Promise<string> {
  const out = await sharp(buf, { failOn: "none" }).rotate().resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
  return out.toString("base64");
}
const jpeg = (data: string): Anthropic.Beta.BetaContentBlockParam => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });

// Same comparison as the admin page's duplicate view: no query, no trailing slash, any case.
export const linkKey = (u: string | null | undefined) => (u || "").trim().replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();

/**
 * link (optional): the product link the owner gave for this photo. With a link, only stories carrying the same
 * link can be the original, and the photo must agree; a story with the same link but a photo that does not
 * look like the same post is left for the owner to decide.
 */
export async function guessRevision(original: Buffer, originalType: ImageType, link?: string | null): Promise<RevisionGuess> {
  const store = await getStore();
  const hash = createHash("sha256").update(original).digest("hex");
  const same = await store.findByHash(hash);
  if (same) return { kind: "same", storyId: same.id, sure: true, reason: "이미 올라와 있는 사진과 똑같아요.", itemName: same.itemName, priceText: same.priceText, read: null };

  let image = original;
  let type = originalType;
  try {
    image = await normalizeImage(original);
    type = "image/jpeg";
  } catch {
    // keep as sent
  }
  const c = await classifyStory(image, type);
  const base = { itemName: c.itemName, priceText: c.priceText, read: c.ok ? c : null };
  const all = (await store.listStories()).filter((s) => s.status === "done");
  const key = linkKey(link);
  if (!c.ok) {
    const same = key ? all.find((s) => linkKey(s.link) === key) : null;
    if (same) return { kind: "rev", storyId: same.id, sure: false, reason: "링크가 같은 예전 스토리가 있어요. AI가 사진을 읽지 못해서 직접 확인해 주세요.", ...base };
    return { kind: "new", storyId: null, sure: false, reason: c.reason || "AI가 사진을 읽지 못했어요.", ...base };
  }
  if (!c.itemName && !key) return { kind: "new", storyId: null, sure: true, reason: "상품이 없는 스토리라 새로 올려요.", ...base };
  let scored: Story[];
  if (key) {
    scored = all.filter((s) => linkKey(s.link) === key).sort((a, b) => Number(a.hidden) - Number(b.hidden)).slice(0, MAX_CANDIDATES);
    if (!scored.length) return { kind: "new", storyId: null, sure: true, reason: "이 링크로 올린 예전 스토리가 없어서 새 스토리예요.", ...base };
  } else {
    scored = all
      .filter((s) => s.itemName)
      .map((s) => ({ s, score: similar(c.itemName, s.itemName) + (shownCategory(s) === c.category ? 0.15 : 0) + (s.hidden ? -0.05 : 0) }))
      .filter((x) => x.score >= 0.35)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_CANDIDATES)
      .map((x) => x.s);
    if (!scored.length) return { kind: "new", storyId: null, sure: true, reason: "링크 없이 사진만 봤어요. 비슷한 예전 스토리가 없어요.", ...base };
  }

  const cands: { story: Story; data: string }[] = [];
  for (const s of scored) {
    try {
      cands.push({ story: s, data: await thumb(await store.getImage(s.imageUrl)) });
    } catch (err) {
      console.error("guessRevision: could not read " + s.id, err);
    }
  }
  if (!cands.length) return { kind: "new", storyId: null, sure: false, reason: "예전 사진을 불러오지 못해서 비교하지 못했어요.", ...base };

  const content: Anthropic.Beta.BetaContentBlockParam[] = [{ type: "text", text: "NEW story:" }, jpeg(await thumb(image))];
  cands.forEach((x, i) => {
    content.push({ type: "text", text: `Existing ${i + 1}${key ? " (posted with the same product link)" : ""} (${x.story.itemName}${x.story.priceText ? ", " + x.story.priceText : ""}):` });
    content.push(jpeg(x.data));
  });
  const client = new Anthropic();
  const model = process.env.CLASSIFY_MODEL || "claude-opus-5-5";
  const fallback = model.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
  try {
    const response = await client.beta.messages.parse({
      model,
      max_tokens: 8000,
      ...fallback,
      output_config: { effort: "low", format: betaZodOutputFormat(Compare) },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
    const r = response.parsed_output;
    if (response.stop_reason === "refusal" || !r) return { kind: "new", storyId: null, sure: false, reason: "AI가 비교하지 못했어요. 직접 골라 주세요.", ...base };
    const hit = r.match !== null && r.match >= 1 && r.match <= cands.length ? cands[r.match - 1].story : null;
    const why = r.reason.trim();
    if (key) {
      // same link, but the AI does not see the same post: the owner decides (suggest the first same-link story)
      if (!hit) return { kind: "rev", storyId: cands[0].story.id, sure: false, reason: "링크는 같은데 사진이 달라 보여요. " + why, ...base };
      return { kind: r.identical ? "same" : "rev", storyId: hit.id, sure: r.sure, reason: "링크 같음 · " + why, ...base };
    }
    if (!hit) return { kind: "new", storyId: null, sure: r.sure, reason: "링크 없이 사진만 봤어요. " + (why || "맞는 예전 스토리가 없어요."), ...base };
    return { kind: r.identical ? "same" : "rev", storyId: hit.id, sure: r.sure, reason: "링크 없이 사진만 봤어요. " + why, ...base };
  } catch (err) {
    console.error("guessRevision compare failed", err);
    return { kind: "new", storyId: null, sure: false, reason: "비교 중 오류가 났어요. 직접 골라 주세요.", ...base };
  }
}
