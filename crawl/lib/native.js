// 크롤러용 `lib/native.js` 대신: 앱의 campaign/sources.js 를 그대로 Node 에서 돌리려고 http() 만 fetch 로.
// (deploy-web.sh 가 webapp 저장소의 crawl/lib/native.js 로 복사한다)
export async function http(url, opts = {}) {
  try { return await once(url, opts); } catch { /* 한 번 더 */ }
  try { return await once(url, opts); } catch (e) {
    throw new Error(`${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ""}`);
  }
}
async function once(url, { method = "GET", headers = {}, body, timeout = 20000 } = {}) {
  const res = await fetch(url, {
    method, signal: AbortSignal.timeout(Math.max(timeout, 60000)),
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* HTML */ }
  return { ok: res.ok, status: res.status, data };
}
