import { createHash, randomBytes } from "crypto";
import sharp from "sharp";
import { classifyStory, type Classification, type ImageType } from "./classify";
import { getStore } from "./store";
import type { Store } from "./store";
import type { LinkBox, QueuedLink, Story } from "./types";

const MIN = 60 * 1000;
// A link waits up to this long for the story it belongs to.
const LINK_BEFORE_STORY = 60 * MIN;
// A link that arrives after its story still finds it within this window.
const LINK_AFTER_STORY = 15 * MIN;

const newId = () => Date.now().toString(36) + randomBytes(4).toString("hex");

const EXT: Record<ImageType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Reads the real type from the file's first bytes; the phone's label can't be trusted. */
export function sniffImage(buf: Buffer): ImageType | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buf.length > 6 && buf.toString("ascii", 0, 3) === "GIF") return "image/gif";
  return null;
}

/** Runs one stage of saving and names the stage in the error, so a failure says where it happened. */
async function step<T>(label: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    console.error(label + " failed", err);
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(label + " 실패: " + msg.slice(0, 200));
  }
}

export type IngestResult =
  | { kind: "duplicate"; story: Story }
  | { kind: "created"; story: Story };

/**
 * Turns any accepted picture into a JPEG no larger than 1920px on its long side:
 * small enough to store cheaply and to send to the AI, still sharp on a phone.
 */
export async function normalizeImage(input: Buffer): Promise<Buffer> {
  // Cut away plain black bands along the edges (letterboxing), so the story fills the viewer.
  let trimmed = input;
  try {
    const t = await sharp(input, { failOn: "none" }).rotate().trim({ background: "#000000", threshold: 24 }).toBuffer({ resolveWithObject: true });
    const meta = await sharp(input, { failOn: "none" }).rotate().metadata();
    // keep the trim only if something real is left (not a mostly black picture)
    if (meta.width && meta.height && t.info.width * t.info.height > meta.width * meta.height * 0.4) trimmed = t.data;
  } catch {
    // nothing to trim, or a picture that is all one colour
  }
  return sharp(trimmed, { failOn: "none" })
    .rotate()
    .resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
}

/** known: what the AI already read from this photo (the admin's 사진 올리기 judges first), so it is not read twice. */
export async function ingestStory(original: Buffer, originalType: ImageType, takenAt: Date | null, known?: Classification | null): Promise<IngestResult> {
  const store = await step("데이터베이스 연결", () => getStore());
  // The hash is taken from the file as sent, so the shortcut resending the same photo is recognised.
  const hash = createHash("sha256").update(original).digest("hex");
  const existing = await step("기록 확인", () => store.findByHash(hash));
  if (existing) return { kind: "duplicate", story: existing };

  let image = original;
  let type = originalType;
  try {
    image = await normalizeImage(original);
    type = "image/jpeg";
  } catch (err) {
    // An image sharp can't read is kept as sent; the size check before this keeps it within limits.
    console.error("normalizeImage failed", err);
  }

  const now = new Date();
  // A creation time far in the future or before Instagram existed is a broken value: use now.
  const when = takenAt && takenAt.getTime() <= now.getTime() + 5 * MIN && takenAt.getFullYear() > 2010 ? takenAt : now;
  const id = newId();
  const imageUrl = await step("이미지 저장", () => store.putImage(id + "-" + hash.slice(0, 12) + "." + EXT[type], image, type));

  const story: Story = {
    id,
    imageUrl,
    imageHash: hash,
    takenAt: when.toISOString(),
    createdAt: now.toISOString(),
    category: "etc",
    itemName: "",
    priceText: "",
    sure: false,
    altCategory: null,
    reason: "",
    link: null,
    hidden: false,
    checked: false,
    status: "pending",
    linkBox: null,
    stickerChecked: false,
  };
  try {
    await step("기록 저장", () => store.insertStory(story));
  } catch (err) {
    // The same picture sent twice at the same moment: keep the first one.
    const again = await store.findByHash(hash);
    if (again) return { kind: "duplicate", story: again };
    throw err;
  }

  await attachWaitingLink(story);

  const c = known && known.ok ? known : await classifyStory(image, type);
  let cleanUrl: string | undefined;
  if (c.linkBox) cleanUrl = await swapForErased(store, id, imageUrl, image, c.linkBox);
  const updated = await store.updateStory(id, {
    ...(cleanUrl ? { imageUrl: cleanUrl } : {}),
    category: c.category,
    itemName: c.itemName,
    priceText: c.priceText,
    sure: c.sure,
    altCategory: c.altCategory,
    reason: c.reason,
    status: c.ok ? "done" : "failed",
    linkBox: c.linkBox,
    stickerChecked: c.ok,
  });
  return { kind: "created", story: updated ?? story };
}

/** Story first, link already copied: take the newest unused link from shortly before the story. */
async function attachWaitingLink(story: Story) {
  const store = await getStore();
  const t = Date.parse(story.takenAt);
  const candidates = (await store.listLinks())
    .filter((l) => !l.storyId)
    .filter((l) => {
      const lt = Date.parse(l.createdAt);
      return lt <= t + 2 * MIN && lt >= t - LINK_BEFORE_STORY;
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const link = candidates[0];
  if (!link) return;
  await store.updateLink(link.id, { storyId: story.id });
  await store.updateStory(story.id, { link: link.url });
  story.link = link.url;
}

/** Link arrives: give it to a recent story that has none, otherwise keep it waiting for the next story. */
export async function addLink(url: string): Promise<{ link: QueuedLink; story: Story | null }> {
  const store = await getStore();
  const now = Date.now();
  const link: QueuedLink = { id: newId(), url, createdAt: new Date(now).toISOString(), storyId: null };

  const recent = (await store.listStories())
    .filter((s) => !s.link && !s.hidden)
    .filter((s) => {
      const t = Date.parse(s.takenAt);
      return t <= now && t >= now - LINK_AFTER_STORY;
    })
    .sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt));
  const story = recent[0] ?? null;
  if (story) {
    link.storyId = story.id;
    await store.updateStory(story.id, { link: url });
  }
  await store.insertLink(link);
  return { link, story: story ? { ...story, link: url } : null };
}

export function cleanUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // A shared link often comes with text around it: take the first http(s) address.
  const m = raw.match(/https?:\/\/[^\s<>"']+/);
  if (!m) return null;
  try {
    const u = new URL(m[0]);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

const KST = 9 * 3600 * 1000;
/** The Korea-time midnight that ends today (days = 0), tomorrow (1) or the day after (2). */
export function kstMidnight(days: number, now = Date.now()): string {
  const k = new Date(now + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + 1 + days) - KST).toISOString();
}

/** Hides every story whose timer has run out, and returns the list as it now stands. */
export async function hideDue(store: Store, all: Story[]): Promise<Story[]> {
  const now = Date.now();
  const out: Story[] = [];
  for (const s of all) {
    if (s.hideAt && Date.parse(s.hideAt) <= now) {
      const patch = { hidden: true, hideAt: null, pinnedAt: null };
      out.push((await store.updateStory(s.id, patch)) ?? { ...s, ...patch });
    } else out.push(s);
  }
  return out;
}

/** Only Musinsa curator links earn the owner a share, so they are the only product links taken. */
export function isCuratorLink(url: string): boolean {
  try {
    const u = new URL(url);
    return /^(www\.)?musinsa\.com$/i.test(u.hostname) && /^\/curator\/goods\/[^/]+/.test(u.pathname);
  } catch {
    return false;
  }
}
export const CURATOR_ONLY = "무신사 큐레이터 링크(www.musinsa.com/curator/goods/...)만 넣을 수 있어요.";

/** Finds the link sticker for stories saved before that was read. Returns how many were handled and how many remain. */
export async function locateStickers(limit: number): Promise<{ done: number; found: number; left: number }> {
  const store = await getStore();
  const todo = (await store.listStories()).filter((s) => !s.linkBox && !s.stickerChecked);
  let found = 0;
  const batch = todo.slice(0, limit);
  for (const s of batch) {
    let box = null;
    let img: Buffer | null = null;
    try {
      img = await store.getImage(s.imageUrl);
      const c = await classifyStory(img, sniffImage(img) ?? "image/jpeg");
      if (!c.ok) continue;
      box = c.linkBox;
    } catch (err) {
      console.error("locateStickers failed for " + s.id, err);
      continue;
    }
    if (box) found += 1;
    let cleanUrl: string | undefined;
    if (box && img) cleanUrl = await swapForErased(store, s.id, s.imageUrl, img, box);
    await store.updateStory(s.id, { linkBox: box, stickerChecked: true, ...(cleanUrl ? { imageUrl: cleanUrl } : {}) });
  }
  return { done: batch.length, found, left: todo.length - batch.length };
}

/**
 * Paints over the link sticker with the colour of the background around it.
 * The colour is the median of a thin ring just outside the sticker, so a neighbouring
 * white box touching one side does not tint it.
 */
export async function eraseSticker(image: Buffer, box: LinkBox): Promise<Buffer> {
  const { data, info } = await sharp(image, { failOn: "none" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const padX = box.w * W * 0.03;
  const padY = box.h * H * 0.06;
  const x0 = Math.max(0, Math.floor(box.x * W - padX));
  const y0 = Math.max(0, Math.floor(box.y * H - padY));
  const x1 = Math.min(W, Math.ceil((box.x + box.w) * W + padX));
  const y1 = Math.min(H, Math.ceil((box.y + box.h) * H + padY));
  const ring = 5;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = Math.max(0, y0 - ring); y < Math.min(H, y1 + ring); y += 1) {
    for (let x = Math.max(0, x0 - ring); x < Math.min(W, x1 + ring); x += 1) {
      if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
      const i = (y * W + x) * 3;
      rs.push(data[i]);
      gs.push(data[i + 1]);
      bs.push(data[i + 2]);
    }
  }
  if (!rs.length) return image;
  const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  const fill = `rgb(${med(rs)},${med(gs)},${med(bs)})`;
  const w = x1 - x0;
  const h = y1 - y0;
  const m = 3; // soft edge so the patch melts into the background
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w + m * 4}" height="${h + m * 4}"><defs><filter id="f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${m / 2}"/></filter></defs><rect x="${m * 2}" y="${m * 2}" width="${w}" height="${h}" rx="${Math.round(h * 0.3)}" fill="${fill}" filter="url(#f)"/><rect x="${m * 2 + 2}" y="${m * 2 + 2}" width="${w - 4}" height="${h - 4}" rx="${Math.round(h * 0.3)}" fill="${fill}"/></svg>`;
  return sharp(image, { failOn: "none" })
    .composite([{ input: Buffer.from(svg), left: Math.max(0, x0 - m * 2), top: Math.max(0, y0 - m * 2) }])
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
}

/** Saves the sticker-free picture under a new name and removes the old file. Returns the new address, or nothing on failure. */
async function swapForErased(store: Store, id: string, oldUrl: string, image: Buffer, box: LinkBox): Promise<string | undefined> {
  try {
    const clean = await eraseSticker(image, box);
    // The first picture is kept: the story row may still point at it for a moment (or for good, if the
    // step that saves the new address fails), and a story must never be left without its picture.
    void oldUrl;
    return await store.putImage(id + "-c" + randomBytes(3).toString("hex") + ".jpg", clean, "image/jpeg");
  } catch (err) {
    console.error("eraseSticker failed for " + id, err);
    return undefined;
  }
}

/**
 * Puts a new picture on a story that is already there (the owner fixed the image). Everything else stays:
 * the link, the category, the name, the marks, the visit counts. The link sticker in the new picture is
 * painted out as on upload; reading the picture again never changes the saved name or category.
 */
export async function replaceImage(id: string, original: Buffer, originalType: ImageType, priceText?: string, known?: Classification | null): Promise<Story> {
  const store = await getStore();
  const story = await store.getStory(id);
  if (!story) throw new Error("스토리를 찾지 못했어요.");
  const hash = createHash("sha256").update(original).digest("hex");
  const same = await store.findByHash(hash);
  if (same && same.id !== id) throw new Error("이미 다른 상품(" + (same.itemName || "이름 없음") + ")에 올라와 있는 사진이에요.");

  let image = original;
  let type = originalType;
  try {
    image = await normalizeImage(original);
    type = "image/jpeg";
  } catch (err) {
    console.error("normalizeImage failed", err);
  }
  // named like an upload (id + start of the hash), so "원본 사진 저장" finds this new one
  let imageUrl = await store.putImage(id + "-" + hash.slice(0, 12) + "." + EXT[type], image, type);
  let linkBox: LinkBox | null = null;
  try {
    const c = known && known.ok ? known : await classifyStory(image, type);
    if (c.ok && c.linkBox) {
      linkBox = c.linkBox;
      imageUrl = (await swapForErased(store, id, imageUrl, image, c.linkBox)) ?? imageUrl;
    }
  } catch (err) {
    console.error("replaceImage: reading the new picture failed for " + id, err);
  }
  const patch: Partial<Story> = { imageUrl, imageHash: hash, linkBox, stickerChecked: true, ...(priceText ? { priceText } : {}) };
  const updated = await store.updateStory(id, patch);
  return updated ?? { ...story, ...patch };
}

/**
 * 되돌리기 after a picture was replaced: puts back the earlier picture, which is never deleted on replace.
 * Only a picture of this same story (its own file name) is accepted.
 */
export async function restoreImage(id: string, prev: unknown): Promise<Story> {
  const store = await getStore();
  const story = await store.getStory(id);
  if (!story) throw new Error("스토리를 찾지 못했어요.");
  const p = (prev ?? {}) as Record<string, unknown>;
  const imageUrl = typeof p.imageUrl === "string" ? p.imageUrl : "";
  const imageHash = typeof p.imageHash === "string" && /^[0-9a-f]{64}$/.test(p.imageHash) ? p.imageHash : "";
  const file = decodeURIComponent(imageUrl.split("?")[0].split("/").pop() || "");
  if (!imageUrl || !imageHash || !file.startsWith(id + "-")) throw new Error("되돌릴 사진 정보가 맞지 않아요.");
  const b = p.linkBox as Record<string, unknown> | null;
  const linkBox: LinkBox | null =
    b && ["x", "y", "w", "h"].every((k) => typeof b[k] === "number") ? { x: b.x as number, y: b.y as number, w: b.w as number, h: b.h as number } : null;
  const patch: Partial<Story> = { imageUrl, imageHash, linkBox, ...(typeof p.priceText === "string" ? { priceText: p.priceText.slice(0, 80) } : {}) };
  const updated = await store.updateStory(id, patch);
  return updated ?? { ...story, ...patch };
}
