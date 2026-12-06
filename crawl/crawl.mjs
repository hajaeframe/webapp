// 웹판 체험단 모으기(2026-12-06 사용자 요청): GitHub Actions 가 화 · 목 · 토 아침 7시(KST)에 돌린다.
// 앱과 같은 campaign/sources.js 로 네 사이트를 읽고, 이전 data/campaigns.json 과 합쳐 최근 7일 동안 본 글만 남긴다.
// 실행: node crawl/crawl.mjs data/campaigns.json   (webapp 저장소 루트에서, crawl/ 에 npm i 한 뒤)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { DOMParser } from "linkedom";

globalThis.DOMParser = DOMParser; // 어댑터가 브라우저처럼 HTML 을 읽게
const { loadAll, SOURCES } = await import("./campaign/sources.js");

const out = process.argv[2] || "data/campaigns.json";
const KEEP = 7 * 86400000;
const now = Date.now();

let old = [];
try { old = JSON.parse(await readFile(out, "utf8")).items || []; } catch { /* 처음 */ }

const { items, errors } = await loadAll();
for (const e of errors) console.warn("실패:", e);
if (!items.length) {
  console.error("한 곳도 읽지 못해서 이전 파일을 그대로 둔다");
  process.exit(1);
}

// 같은 글은 새로 읽은 값으로(신청 수 · 마감), 처음 본 시각은 남긴다
const byId = new Map(old.map((x) => [x.id, x]));
for (const x of items) byId.set(x.id, { ...x, firstSeen: byId.get(x.id)?.firstSeen || now, seenAt: now });
const kept = [...byId.values()].filter((x) => now - (x.seenAt || 0) <= KEEP && (!x.endAt || x.endAt > now));

const count = Object.fromEntries(SOURCES.map((s) => [s.name, kept.filter((x) => x.source === s.name).length]));
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify({ at: now, count, errors, items: kept }));
console.log(`이번 ${items.length}개 · 남긴 ${kept.length}개`, count);
