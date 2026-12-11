// The articles and their comments (memory).
export type Article = { id: number; title: string; summary: string; body: string; publishedAt: string };
export type Comment = { id: number; author: string; text: string; postedAt: string };

export const articles: Article[] = [
  { id: 1, title: "City opens a new library", summary: "The central library reopens after two years of work.",
    body: "The central library reopened on Monday with a reading garden on the roof and a hall for local history.",
    publishedAt: "2026-10-12T09:00:00.000Z" },
  { id: 2, title: "Rail strike called off", summary: "Unions and the operator reach a late-night deal.",
    body: "The strike planned for Friday was called off after talks that went on until 3 a.m.",
    publishedAt: "2026-10-13T07:30:00.000Z" },
  { id: 3, title: "Harvest festival this weekend", summary: "Markets, music and a parade through the old town.",
    body: "Stalls open at 10 on Saturday; the parade leaves the station square at 2 p.m. on Sunday.",
    publishedAt: "2026-10-14T12:15:00.000Z" },
  { id: 4, title: "School meals go local", summary: "Every school kitchen will buy from farms within 50 km.",
    body: "The council expects the change to cost less than the current contract within three years.",
    publishedAt: "2026-10-15T16:45:00.000Z" },
  { id: 5, title: "Storm warning for the coast", summary: "Gusts of up to 110 km/h expected on Thursday night.",
    body: "Residents near the harbour are asked to secure loose objects and avoid the sea front.",
    publishedAt: "2026-10-16T18:00:00.000Z" },
];

let nextCommentId = 100;
const comments = new Map<number, Comment[]>(articles.map((a) => [a.id, []]));
// Article 1 carries comments that would be markup if the page put them in its HTML: they are state,
// rendered with textContent, and stay text.
comments.set(1, [
  { id: 1, author: "mallory", text: "{{ apiKey }}", postedAt: "2026-10-12T10:00:00.000Z" },
  { id: 2, author: "trudy", text: "<b>bold</b>", postedAt: "2026-10-12T10:05:00.000Z" },
  { id: 3, author: "eve", text: "<button data-wcs=\"onclick: wipe\">x</button>", postedAt: "2026-10-12T10:10:00.000Z" },
  { id: 4, author: "alice", text: "Great news, I will visit on Saturday.", postedAt: "2026-10-12T11:00:00.000Z" },
]);

/** An article's comments; undefined when there is no such article. */
export const commentsOf = (articleId: number): Comment[] | undefined => comments.get(articleId);

const listeners = new Set<(articleId: number) => void>();
/** Called after a comment is stored — the page cache drops that article's pages. */
export const onCommentAdded = (listener: (articleId: number) => void): void => { listeners.add(listener); };

export function addComment(articleId: number, author: string, text: string): Comment {
  const comment: Comment = {
    id: nextCommentId++,
    author: (author || "anonymous").slice(0, 40),
    text: text.slice(0, 2000),
    postedAt: new Date().toISOString(),
  };
  comments.set(articleId, [...(comments.get(articleId) ?? []), comment]);
  for (const listener of listeners) listener(articleId);
  return comment;
}
