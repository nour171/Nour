const express = require("express");
const path = require("path");
const app = express();
app.use(express.json({limit:"1mb"}));
app.use(express.static(path.join(__dirname,"public")));
const PORT = process.env.PORT || 3000;
const TOKEN = process.env.META_ACCESS_TOKEN;
const VERSION = process.env.META_API_VERSION || "v27.0";

async function graph(pathOrUrl) {
  const url = pathOrUrl.startsWith("http") ? new URL(pathOrUrl)
    : pathOrUrl.startsWith(`${VERSION}/`) ? new URL(`https://graph.facebook.com/${pathOrUrl}`)
    : new URL(`https://graph.facebook.com/${VERSION}/${pathOrUrl}`);
  if (!url.searchParams.has("access_token")) url.searchParams.set("access_token", TOKEN);
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error?.message || `Meta API returned ${response.status}`);
  return data;
}
function normalizeUrl(s) {
  let u; try { u = new URL(s); } catch { throw new Error("رابط الفيديو غير صحيح."); }
  if (!["facebook.com","www.facebook.com","m.facebook.com","fb.watch"].includes(u.hostname)) throw new Error("من فضلك استخدم رابطًا من Facebook فقط.");
  return u.toString();
}
function rankComments(comments) {
  const map = new Map(), people = new Set();
  for (const c of comments) {
    const name = c.from?.name || "مستخدم غير معروف";
    const message = String(c.message || c.text || "").trim();
    if (!message) continue;
    people.add(name);
    const key = name + "\\u0000" + message;
    const old = map.get(key) || {name,message,count:0};
    old.count++; map.set(key,old);
  }
  const ranking = [...map.values()].sort((a,b)=>b.count-a.count || a.name.localeCompare(b.name,"ar") || a.message.localeCompare(b.message,"ar"));
  return {ranking, people:people.size, repeatedTexts:ranking.filter(x=>x.count>1).length};
}
app.post("/api/analyze", async (req,res) => {
  try {
    if (!TOKEN) return res.status(503).json({error:"الخادم لم يتم ربطه بعد بـ Meta Access Token. راجع ملف README وإعداد META_ACCESS_TOKEN."});
    const permalink = normalizeUrl(req.body?.url || "");
    // Meta URL lookup may resolve supported public URLs; unsupported share links need a numeric video ID.
    let lookup;
    try { lookup = await graph(`?id=${encodeURIComponent(permalink)}&fields=id`); }
    catch { throw new Error("لم تستطع Meta تحويل الرابط إلى معرّف فيديو. جرّب رابط الفيديو الأصلي أو أدخل Video ID بعد تحويله من لوحة Meta."); }
    const videoId = lookup.id;
    if (!videoId) throw new Error("لم يتم العثور على معرّف للفيديو من هذا الرابط.");
    const video = await graph(`${encodeURIComponent(videoId)}?fields=id,name,description,created_time,from`);
    let comments=[], next=`${VERSION}/${encodeURIComponent(videoId)}/comments?limit=100&filter=stream&summary=total_count&fields=id,message,from,created_time`;
    let totalFromSummary=null, pages=0;
    while(next && pages<100){
      const page=await graph(next);
      if (pages===0) totalFromSummary=page.summary?.total_count ?? null;
      comments.push(...(page.data||[])); next=page.paging?.next || null; pages++;
    }
    const ranked=rankComments(comments);
    res.json({video,total_comments:comments.length,available_total_count:totalFromSummary,unique_people:ranked.people,repeated_texts:ranked.repeatedTexts,top3:ranked.ranking.slice(0,3),ranking:ranked.ranking,comments});
  } catch(e) { res.status(400).json({error:e.message}); }
});
app.get("/api/health",(req,res)=>res.json({ok:true,metaTokenConfigured:Boolean(TOKEN)}));
app.listen(PORT,()=>console.log(`Abu Shahd app running on ${PORT}`));
