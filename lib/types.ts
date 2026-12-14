import { categoryFromName, unifyTerms } from "./terms";
export const CATEGORIES = ["top", "bottom", "outer", "shoes", "acc", "etc"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  top: "상의",
  bottom: "하의",
  outer: "아우터",
  shoes: "신발",
  acc: "ACC",
  etc: "기타",
};

/** Where the "상품링크" sticker sits in the picture, as fractions (0..1) of its width and height. */
export interface LinkBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SaleState = "soldout" | "expired" | null;

export type StoryStatus = "pending" | "done" | "failed";

export interface Story {
  id: string;
  imageUrl: string;
  imageHash: string;
  /** When the story was posted (the photo's creation time), ISO string. */
  takenAt: string;
  /** When the server received it, ISO string. */
  createdAt: string;
  category: Category;
  itemName: string;
  priceText: string;
  /** false = the AI was not sure; shows up as "확인 필요" in the admin page. */
  sure: boolean;
  altCategory: Category | null;
  reason: string;
  link: string | null;
  hidden: boolean;
  /** true once the owner confirmed or changed the category by hand. */
  checked: boolean;
  status: StoryStatus;
  linkBox: LinkBox | null;
  /** true once the AI has looked for the sticker (found or not), so it is not asked again. */
  stickerChecked: boolean;
  /** Marks shown on the picture: a time sale, and whether the deal is over. */
  timeSale?: boolean;
  saleState?: SaleState;
  /** Set when the owner marks the story as 대표: it leads its category on the 전체 view, earliest mark first. */
  pinnedAt?: string | null;
  /** Timer: the moment (a Korea-time midnight) the story hides itself from the site. */
  hideAt?: string | null;
  /** The owner's own check mark (a private note in the admin page): when it was put on. */
  markedAt?: string | null;
}

export interface QueuedLink {
  id: string;
  url: string;
  createdAt: string;
  storyId: string | null;
}

/** What visitors get: no hashes, no internal notes. */
export interface PublicStory {
  id: string;
  imageUrl: string;
  takenAt: string;
  category: Category;
  itemName: string;
  priceText: string;
  link: string | null;
  linkBox: LinkBox | null;
  timeSale: boolean;
  saleState: SaleState;
  pinnedAt: string | null;
  hideAt: string | null;
}

/** The category to show: the saved one, unless the owner never confirmed it and the name says otherwise. */
export function shownCategory(s: { category: Category; itemName: string; checked: boolean }): Category {
  if (s.checked) return s.category;
  return categoryFromName(unifyTerms(s.itemName)) ?? s.category;
}

/** Older unsure stories whose name a fixed rule now settles (드로즈 → 기타) stop showing "확인 필요". */
export function settledByName(s: { itemName: string; checked: boolean; status: StoryStatus }): Partial<Pick<Story, "sure" | "altCategory">> {
  if (s.checked || s.status === "failed" || !categoryFromName(unifyTerms(s.itemName))) return {};
  return { sure: true, altCategory: null };
}

export function toPublic(s: Story): PublicStory {
  return {
    id: s.id,
    imageUrl: s.imageUrl,
    takenAt: new Date(orderTime(s)).toISOString(),
    category: shownCategory(s),
    itemName: unifyTerms(s.itemName),
    priceText: s.priceText,
    link: s.link,
    linkBox: s.linkBox ?? null,
    timeSale: Boolean(s.timeSale),
    saleState: s.saleState ?? null,
    pinnedAt: s.pinnedAt ?? null,
    hideAt: s.hideAt ?? null,
  };
}

export function isCategory(v: unknown): v is Category {
  return typeof v === "string" && (CATEGORIES as readonly string[]).includes(v);
}

// A phone often labels a picked photo with the moment it was picked, not when the story was posted, so a
// whole batch gets nearly the same time in a jumbled order. A time that close to the upload says nothing:
// then the upload moment orders it, and uploads go one at a time in the order the photos were picked.
const SAME_MOMENT = 15 * 60 * 1000;

export function orderTime(s: { takenAt: string; createdAt: string }): number {
  const t = Date.parse(s.takenAt);
  const c = Date.parse(s.createdAt);
  return Math.abs(c - t) < SAME_MOMENT ? c : t;
}

/** Newest first. */
export const byNewest = (a: { takenAt: string; createdAt: string }, b: { takenAt: string; createdAt: string }) =>
  orderTime(b) - orderTime(a);
