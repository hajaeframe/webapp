// 체험단 모집글 가져오기 + '레터' 기준으로 고르기. 플랫폼(사이트) 넷: 리뷰노트(API) · 강남맛집 · 디너의여왕 · 리뷰플레이스(목록 HTML 을 읽음).
// 레뷰는 목록을 앱 안에서만 불러와(공개 주소 없음), 포블로그는 목록에 신청자 수가 없어(경쟁률 계산 불가) 빠져 있다(2026-12-06 확인).
// 기준은 사용자가 만든 claude.ai 아티팩트 '체험단 레터'(2026-11-08)와 같다: 내 지역 다섯 곳 · 경쟁률(신청/모집) · 강추/방문/배송/도전 네 묶음.
// 사이트마다 어댑터 하나 → 같은 모양 { id, source, title, offer, image, gugun, area, type, channel, recruit, applicants, point, value, endAt, url }
import { http } from "../lib/native.js";

// 내 지역(방문형): 리뷰노트 구·군 id. 바꾸려면 여기만 고친다.
export const AREAS = [
  { name: "송파·잠실", guguns: [["송파구", 152]] },
  { name: "강남·서초", guguns: [["강남구", 134], ["서초구", 147]] },
  { name: "성동·성수", guguns: [["성동구", 144]] },
  { name: "강동·천호", guguns: [["강동구", 138]] },
  { name: "하남·미사", guguns: [["하남시", 137]] },
];
const AREA_OF = Object.fromEntries(AREAS.flatMap((a) => a.guguns.map(([g]) => [g, a.name])));
const HOME_GUGUN = 300; // 리뷰노트 '재택'(배송·기자단·구매평)

// 리뷰노트의 이미지 축소 주소(img.reviewnote.cloud)는 다른 곳에서 부르면 403 이라 원본을 바로 쓴다
const RN_IMG = (key) => `https://firebasestorage.googleapis.com/v0/b/reviewnote-e92d9.appspot.com/o/${encodeURIComponent(key)}?alt=media`;
const RN_TYPE = { VISIT: "방문형", TAKEOUT: "포장", DELIVERY: "배송형", PAYBACK: "구매평", REPORTER: "기자단" };
const RN_CHANNEL = { BLOG: "블로그", BLOG_CLIP: "블로그+클립", INSTAGRAM: "인스타", REELS: "릴스", YOUTUBE: "유튜브", SHORTS: "쇼츠", TIKTOK: "틱톡" };
const UA = { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Safari/537.36" };

async function rnPage(gugun, page) {
  const q = `gugunSelected=${encodeURIComponent(gugun)}&limit=16&page=${page}&s=default`;
  const res = await http(`https://www.reviewnote.co.kr/api/v2/campaigns?${q}`, { proxy: `/rn/api/v2/campaigns?${q}`, headers: UA });
  if (!res.ok) throw new Error(`리뷰노트 응답 ${res.status}`);
  const d = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
  return d?.objects || [];
}

async function reviewnote() {
  const near = AREAS.flatMap((a) => a.guguns.map(([, id]) => id)).join("|");
  // 내 지역 8쪽(128개) + 재택 5쪽(80개)을 한 번에
  const jobs = [...Array.from({ length: 8 }, (_, p) => rnPage(near, p)), ...Array.from({ length: 5 }, (_, p) => rnPage(HOME_GUGUN, p))];
  const pages = await Promise.allSettled(jobs);
  if (pages.every((p) => p.status === "rejected")) throw pages[0].reason;
  const seen = new Set();
  return pages.flatMap((p) => (p.status === "fulfilled" ? p.value : [])).filter((o) => !seen.has(o.id) && seen.add(o.id)).map((o) => {
    const gugun = o.sido?.name || "";
    const point = (o.infPoint || 0) + (o.additionalRewardPoint || 0);
    return {
      id: `rn-${o.id}`,
      source: "리뷰노트",
      title: o.title,
      offer: (o.offer || "").trim(),
      image: o.imageKey ? RN_IMG(o.imageKey) : null,
      gugun,
      area: AREA_OF[gugun] || "",
      type: RN_TYPE[o.sort] || o.sort,
      visit: o.sort === "VISIT" || (o.sort === "TAKEOUT" && !!AREA_OF[gugun]),
      channel: RN_CHANNEL[o.channel] || o.channel,
      recruit: o.infNum || 0,
      applicants: o.applicantCount || 0,
      point,
      value: Math.max(wonIn(o.offer), point),
      endAt: o.applyEndAt ? new Date(o.applyEndAt).getTime() : null,
      url: `https://www.reviewnote.co.kr/campaigns/${o.id}`,
    };
  });
}

// 제공 내용에서 금액(원) 읽기: "5만원", "16만 원", "48,000원", "(133,030원)" → 가장 큰 값
export function wonIn(text = "") {
  let best = 0;
  for (const m of String(text).matchAll(/(\d+(?:\.\d+)?)\s*만\s*원?/g)) best = Math.max(best, Math.round(parseFloat(m[1]) * 10000));
  for (const m of String(text).matchAll(/(\d{1,3}(?:,\d{3})+|\d{4,})\s*원/g)) best = Math.max(best, parseInt(m[1].replace(/,/g, ""), 10));
  return best;
}

// ── HTML 목록을 읽는 사이트 공통 ──────────────────────────────
const DAY_MS = 86400000;
const page = (html) => new DOMParser().parseFromString(String(html || ""), "text/html");
const num = (s) => parseInt(String(s || "").replace(/[^\d]/g, ""), 10) || 0;
const txt = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
const enc = encodeURIComponent;
const daysLeft = (n) => { const d = new Date(); d.setHours(23, 59, 59, 0); return d.getTime() + n * DAY_MS; };
// "3일 남음" · "D - 4" · "오늘 마감" → 마감 시각(그날 끝)
function endFrom(text) {
  const t = String(text || "");
  if (/오늘|D\s*-\s*day/i.test(t)) return daysLeft(0);
  const m = t.match(/(\d+)\s*일/) || t.match(/D\s*-\s*(\d+)/i);
  return m ? daysLeft(+m[1]) : null;
}
// 제목 맨 앞 지역 칸("[서울 송파]" · "[서울/강남]") → 내 지역 이름. 내 지역이 아니면 ""
function regionOf(title) {
  const m = String(title || "").match(/^\s*\[((?:서울|경기)[^\]]*)\]/);
  if (!m) return { region: "", area: "", rest: title };
  const r = m[1].replace(/\//g, " ").trim();
  const area = /송파|잠실/.test(r) ? "송파·잠실" : /강남|서초|삼성|선릉|논현|압구정|반포/.test(r) ? "강남·서초" : /성동|성수|왕십리/.test(r) ? "성동·성수"
    : /강동|천호/.test(r) ? "강동·천호" : /하남|미사/.test(r) ? "하남·미사" : "";
  return { region: r.replace(/^(서울|경기)\s*/, ""), area, rest: String(title).slice(m[0].length).trim() };
}
const CH = [[/reels|릴스/i, "릴스"], [/clip|클립/i, "블로그+클립"], [/insta|인스타/i, "인스타"], [/shorts|쇼츠/i, "쇼츠"], [/youtube|유튜브/i, "유튜브"], [/tiktok|틱톡/i, "틱톡"]];
const channelOf = (s) => (CH.find(([re]) => re.test(s || "")) || [null, "블로그"])[1];
async function getHtml(base, proxy, path) {
  const res = await http(base + path, { proxy: proxy + path, headers: UA });
  if (!res.ok) throw new Error(`응답 ${res.status}`);
  return res.data;
}
function item(source, prefix, o) {
  const { region, area, rest } = regionOf(o.title);
  const visit = o.type === "방문형" || ((o.type === "포장" || o.type === "배달") && !!area);
  const point = o.point || 0;
  return {
    id: `${prefix}-${o.id}`, source, title: area || region ? rest : o.title, offer: o.offer || "", image: o.image || null,
    gugun: region, area: visit ? area : "", type: o.type, visit, channel: o.channel,
    recruit: o.recruit || 0, applicants: o.applicants || 0, point, value: Math.max(wonIn(o.offer), point), endAt: o.endAt, url: o.url,
  };
}
async function collect(jobs) {
  const pages = await Promise.allSettled(jobs);
  if (pages.every((p) => p.status === "rejected")) throw pages[0].reason;
  const seen = new Set();
  return pages.flatMap((p) => (p.status === "fulfilled" ? p.value : [])).filter((x) => x.recruit > 0 && !seen.has(x.id) && seen.add(x.id));
}

// 강남맛집: 지역(ca=20, 시·구로) · 제품(ca=30 = 배송형) · 기자단(ca=40). 한 쪽 30개
const GN = "https://xn--939au0g4vj8sq.net";
const GN_LOCAL = [["서울", "송파구"], ["서울", "강남구"], ["서울", "서초구"], ["서울", "성동구"], ["서울", "강동구"], ["경기", "하남시"]];
async function gnList(q, rpage) {
  const d = page(await getHtml(GN, "/gn", `/theme/go/_list_cmp_tpl.php?${q}&row_num=30&device=mobile&rpage=${rpage}`));
  return [...d.querySelectorAll("li.list_item")].map((li) => {
    const id = li.getAttribute("data-product");
    const m = txt(li.querySelector(".numb")).match(/신청\s*([\d,]+)\s*\/\s*모집\s*([\d,]+)/);
    const img = li.querySelector("img")?.getAttribute("src") || "";
    return item("강남맛집", "gn", {
      id, title: txt(li.querySelector(".tit")), offer: txt(li.querySelector(".sub_tit")), image: img.startsWith("//") ? "https:" + img : img,
      type: txt(li.querySelector("em.type")) || "방문형", channel: channelOf(li.querySelector(".label em")?.className),
      applicants: m ? num(m[1]) : 0, recruit: m ? num(m[2]) : 0, point: num(txt(li.querySelector("em.point"))),
      endAt: endFrom(txt(li.querySelector(".dday"))), url: `${GN}/cp/?id=${id}`,
    });
  });
}
const gangnam = () => collect([
  ...GN_LOCAL.map(([a, b]) => gnList(`ca=20&local_1=${enc(a)}&local_2=${enc(b)}`, 1)),
  gnList("ca=30", 1), gnList("ca=30", 2), gnList("ca=40", 1),
]);

// 디너의여왕: 지역은 동네 묶음(area1/area2), 배송 · 기자단은 ct. 한 쪽 30개
const DQ = "https://dinnerqueen.net";
const DQ_AREAS = [["서울", "송파/잠실"], ["서울", "강남/논현/압구정"], ["서울", "삼성/선릉"], ["서울", "서초/반포"], ["서울", "강동/천호"], ["서울", "건대/왕십리"], ["경기", "남양주/구리/하남"]];
async function dqList(q, type) {
  const d = page(await getHtml(DQ, "/dq", `/taste?${q}`));
  return [...d.querySelectorAll(".qz-dq-card.campaign")].map((card) => {
    const a = card.querySelector("a.qz-dq-card__link");
    const id = (a?.getAttribute("href") || "").split("/").pop();
    const title = (a?.getAttribute("title") || "").replace(/\s*신청하기\s*$/, "");
    const m = txt(card.querySelector(".apply_badge")).match(/신청\s*([\d,]+)\s*\/\s*([\d,]+)/);
    const pm = txt(card.querySelector(".qz-dq-card__premium-overlay")).match(/([\d,]+)\s*P/);
    return item("디너의여왕", "dq", {
      id, title: title.replace(/\[(프리미엄|릴스|클립|랜덤픽)\]\s*/g, ""), offer: txt(card.querySelector(".qz-dq-card__text p.qz-caption-kr")),
      image: card.querySelector("img")?.getAttribute("src"), type, channel: channelOf(txt(card.querySelector(".qz-dq-card__badge-row")) + title),
      applicants: m ? num(m[1]) : 0, recruit: m ? num(m[2]) : 0, point: pm ? num(pm[1]) : 0,
      endAt: endFrom(txt(card.querySelector(".dday"))), url: `${DQ}/taste/${id}`,
    });
  });
}
const dinnerqueen = () => collect([
  ...DQ_AREAS.map(([a, b]) => dqList(`area1=${enc(a)}&area2=${enc(b)}`, "방문형")),
  dqList(`ct=${enc("배송")}`, "배송형"), dqList(`ct=${enc("배송")}&page=2`, "배송형"), dqList(`ct=${enc("기자단")}`, "기자단"),
]);

// 리뷰플레이스: 지역은 서울 전체(구 필터가 없어 제목 지역 칸으로 고름), 제품 = 배송형. 한 쪽 30개
const RP = "https://www.reviewplace.co.kr";
async function rpList(q, rpage, type) {
  const d = page(await getHtml(RP, "/rp", `/theme/rp/_ajax_cmp_list_tpl.php?${q}&device=mobile&rpage=${rpage}`));
  return [...d.querySelectorAll(".main_item")].map((el) => {
    const id = ((el.querySelector("a")?.getAttribute("href") || "").match(/id=(\d+)/) || [])[1];
    const m = txt(el.querySelector(".application")).match(/신청\s*([\d,]+)\s*\/\s*([\d,]+)/);
    return item("리뷰플레이스", "rp", {
      id, title: txt(el.querySelector(".cmp_title")), offer: txt(el.querySelector(".cmp_info")), image: el.querySelector("img")?.getAttribute("src"),
      type, channel: channelOf(el.querySelector(".cmp_icon > div")?.className), applicants: m ? num(m[1]) : 0, recruit: m ? num(m[2]) : 0,
      endAt: endFrom(txt(el.querySelector(".cmp_dday"))), url: `${RP}/pr/?id=${id}`,
    });
  });
}
const reviewplace = () => collect([
  ...[1, 2, 3, 4].map((p) => rpList(`ct1=${enc("지역")}&location=${enc("서울")}`, p, "방문형")),
  rpList(`ct1=${enc("제품")}`, 1, "배송형"), rpList(`ct1=${enc("제품")}`, 2, "배송형"),
]);

export const SOURCES = [
  { id: "reviewnote", name: "리뷰노트", load: reviewnote },
  { id: "gangnam", name: "강남맛집", load: gangnam },
  { id: "dinnerqueen", name: "디너의여왕", load: dinnerqueen },
  { id: "reviewplace", name: "리뷰플레이스", load: reviewplace },
];

export async function loadAll() {
  const results = await Promise.allSettled(SOURCES.map((s) => s.load()));
  const items = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const errors = results.map((r, i) => (r.status === "rejected" ? `${SOURCES[i].name}: ${r.reason?.message || r.reason}` : null)).filter(Boolean);
  return { items, errors };
}

// 웹판(hajaeframe.github.io/webapp): 브라우저는 사이트를 직접 못 부르므로(CORS) GitHub Actions 가
// 화 · 목 · 토 아침에 모아 둔 data/campaigns.json(최근 7일치)을 읽는다(2026-12-06 사용자 요청). 모으는 쪽은 web/crawl.mjs
export async function loadSaved() {
  const res = await fetch("./data/campaigns.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(res.status === 404 ? "아직 모은 글이 없어요" : `응답 ${res.status}`);
  const d = await res.json();
  return { items: d.items || [], errors: [], at: d.at || null };
}

// ── 레터 기준(아티팩트와 같은 값) ─────────────────────────────
// 경쟁률 = 신청 / 모집. 3:1 이하 '여유'(초록), 10:1 이하 '보통'(주황), 그 위 '치열'(빨강).
// 오늘의 강추: 마감 안 지났고 경쟁 1:1 이하, 또는 3:1 이하면서 5만원 이상 — 금액·경쟁 순으로 5개까지.
// 방문형·내 지역 / 배송형·재택: 경쟁 10:1 이하만, 경쟁 낮은 순.
// 도전 캠페인: 경쟁은 치열하지만 10만원 이상 — 5개까지.
const DAY = 86400000;
export const ratioOf = (x) => x.applicants / Math.max(1, x.recruit);
export const tone = (r) => (r <= 3 ? "green" : r <= 10 ? "orange" : "red");

// 레터는 '고른 글'만: 강추 5 · 방문형 지역마다 3 · 배송형 6 · 도전 3(2026-12-06 사용자 요청 — 사이트가 넷이 되니 너무 많았다).
// 묶음 안에서는 금액 ÷ 경쟁 점수로 고르고, 보여 줄 때는 경쟁 낮은 순. 나머지는 정렬을 바꾸면 전부 본다.
export const LETTER_MAX = { top: 5, perArea: 3, delivery: 6, challenge: 3 };
export function buildLetter(items, now = Date.now()) {
  const open = items.filter((x) => !x.endAt || x.endAt > now).filter((x) => !x.visit || x.area);
  const score = (x) => (x.value || 10000) / (ratioOf(x) + 0.5);
  const byScore = (a, b) => score(b) - score(a);
  const byRatio = (a, b) => ratioOf(a) - ratioOf(b) || b.value - a.value;
  const pick = (list, n) => list.sort(byScore).slice(0, n).sort(byRatio);
  const topPick = open.filter((x) => ratioOf(x) <= 1 || (ratioOf(x) <= 3 && x.value >= 50000)).sort(byScore).slice(0, LETTER_MAX.top);
  const used = new Set(topPick.map((x) => x.id));
  const rest = open.filter((x) => !used.has(x.id));
  const visit = AREAS.flatMap((a) => pick(rest.filter((x) => x.visit && x.area === a.name && ratioOf(x) <= 10), LETTER_MAX.perArea));
  const delivery = pick(rest.filter((x) => !x.visit && ratioOf(x) <= 10), LETTER_MAX.delivery);
  const challenge = rest.filter((x) => ratioOf(x) > 10 && x.value >= 100000).sort((a, b) => b.value - a.value).slice(0, LETTER_MAX.challenge);
  return { top: topPick.map((x) => ({ ...x, reason: reasonFor(x, now) })), visit, delivery, challenge };
}

function reasonFor(x, now) {
  const r = ratioOf(x);
  const left = x.endAt ? Math.floor((x.endAt - now) / DAY) : null;
  const money = x.value >= 10000 ? `${Math.round(x.value / 10000)}만원 상당` : "";
  if (x.applicants === 0) return left != null && left <= 1 ? "곧 마감인데 신청자가 아직 없어요." : `${x.recruit}명 뽑는데 아직 신청자가 없어요.`;
  if (r < 1) return `${x.recruit}명 뽑는데 아직 ${x.applicants}명만 신청했어요.`;
  if (money) return `${money}인데 경쟁이 ${r.toFixed(1)} : 1 이에요.`;
  return `경쟁이 ${r.toFixed(1)} : 1 로 낮아요.`;
}
