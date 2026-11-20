function nKo(s){
  return s.toLowerCase()
    .replace(/[^가-힣a-z0-9 ]/g," ")
    .replace(/\s+/g," ")
    .trim();
}

function nEn(s){
  return s.toLowerCase()
    .replace(/[^a-z0-9 ]/g," ")
    .replace(/\s+/g," ")
    .trim();
}

function nVi(s){
  return s.toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g,"")
    .replace(/đ/g,"d")
    .replace(/[^a-z0-9 ]/g," ")
    .replace(/\s+/g," ")
    .trim();
}

// 베트남어: 성조·đ를 지우지 않는 정규화 (검색어에 성조가 있을 때 비교용)
function nViTone(s){
  return String(s || "").toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ]/gu," ")
    .replace(/\s+/g," ")
    .trim();
}
function hasViTone(s){
  return nViTone(s) !== nVi(s);
}

function nZh(s){
  return s.replace(/\s+/g,"").toLowerCase();
}

function nRu(s){
return String(s||"")
.toLowerCase()
.replace(/ё/g,"е")
.replace(/[^\u0400-\u04FFa-z0-9 ]/g," ")
.replace(/\s+/g," ")
.trim();
}


/* ─────────────────────────────────────────────────
   품목 검색 매칭 (시민 화면 app.js · 관리자 대시보드 공통)
   - exact  : 검색어와 정확히 일치하는 검색어가 있는 품목
   - similar: 부분 일치, 또는 (한국어) 같은 뜻의 말·한 글자 오타로 찾은 품목
              → 화면에는 '유사 품목'으로 구분해 표시
   ───────────────────────────────────────────────── */

// 같은 뜻으로 보는 말 (앞 → 뒤로 바꿔 비교)
const KO_SYNONYMS = [["껍데기", "껍질"], ["달걀", "계란"]];

function koCanon(s){
  let r = String(s || "").replace(/\s+/g, "");
  KO_SYNONYMS.forEach(([a, b]) => { r = r.split(a).join(b); });
  return r;
}

// 한글 음절을 자음·모음 단위로 분해 (오타 비교용)
function toJamo(s){
  const out = [];
  for (const ch of String(s || "")) {
    const code = ch.charCodeAt(0) - 0xAC00;
    if (code >= 0 && code < 11172) {
      out.push("L" + Math.floor(code / 588), "V" + Math.floor((code % 588) / 28));
      if (code % 28) out.push("T" + (code % 28));
    } else {
      out.push(ch);
    }
  }
  return out;
}

function editDistance(a, b){
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// l: LANGS[lang], lang: "ko" | "en" | ...
// 반환: { exact:[품목], similar:[품목], termOf: Map(품목 → 비슷하다고 본 검색어) }
function matchItems(l, lang, keyword){
  // 베트남어 검색어에 성조가 있으면 성조까지 맞춰 비교 (dầu 기름 ≠ đậu 콩)
  // 성조 있는 검색어로만 비교하고, 아무것도 못 찾으면 기존 방식(성조 무시)으로 다시 찾음
  if (lang === "vi" && l && Array.isArray(l.db) && hasViTone(String(keyword || ""))) {
    const toned = matchItemsCore(
      { norm: nViTone, db: l.db }, lang, keyword,
      term => hasViTone(term)
    );
    if (toned.exact.length || toned.similar.length) return toned;
  }
  return matchItemsCore(l, lang, keyword, null);
}

function matchItemsCore(l, lang, keyword, termOk){
  const result = { exact: [], similar: [], termOf: new Map() };
  if (!l || !Array.isArray(l.db)) return result;
  const termsOf = item => termOk ? item.t.filter(termOk) : item.t;
  const q = l.norm(String(keyword || ""));
  if (!q) return result;
  const qc = q.replace(/\s+/g, "");

  const isExactTerm = t => l.norm(t).replace(/\s+/g, "") === qc;
  const isMatchTerm = t => {
    const nt = l.norm(t);
    if (!nt) return false;
    return nt.includes(q) || q.includes(nt) ||
      nt.split(" ").some(w => w.length > 1 && q.includes(w)) || isExactTerm(t);
  };

  // 1) 정확히 일치
  result.exact = l.db.filter(item => termsOf(item).some(isExactTerm));

  // 2) 부분 일치 (기존 방식)
  l.db.forEach(item => {
    if (result.exact.includes(item)) return;
    const t = termsOf(item).find(isMatchTerm);
    if (t) { result.similar.push(item); result.termOf.set(item, t); }
  });

  // 3) 한국어만, 정확히 일치하는 품목이 없을 때
  if (lang === "ko" && !result.exact.length) {
    const qk = koCanon(qc);
    const addBy = test => l.db.forEach(item => {
      if (result.similar.includes(item)) return;
      const t = item.t.find(term => {
        const tk = koCanon(l.norm(term));
        return tk ? test(tk) : false;
      });
      if (t) { result.similar.push(item); result.termOf.set(item, t); }
    });

    // 3-1) 같은 뜻의 말(껍질=껍데기, 계란=달걀)로 맞춰 비교
    addBy(tk => tk === qk ||
      (qk.length >= 2 && tk.length >= 2 && (tk.includes(qk) || qk.includes(tk))));

    // 3-2) 그래도 못 찾았을 때만 한 글자 오타 허용 (세 글자 이상, 자음·모음 1개 차이)
    //      예: 계랸껍질 → 계란껍질. 이미 찾은 경우엔 쓰지 않아 엉뚱한 품목이 섞이지 않게 함
    //      같은 뜻의 말로 바꾼 뒤(계란껍질)와 바꾸기 전 원래 글자(달걀껍데기) 둘 다 비교
    //      예: 달갈껍데기 → 달걀껍데기 (바꾼 뒤에만 비교하면 '달갈'과 '계란'을 비교하게 됨)
    if (!result.similar.length) {
      const near = (a, b) => {
        const maxD = a.length >= 6 ? 2 : (a.length >= 3 ? 1 : 0);
        return maxD > 0 && Math.abs(a.length - b.length) <= 1 &&
          editDistance(toJamo(a), toJamo(b)) <= maxD;
      };
      l.db.forEach(item => {
        if (result.similar.includes(item)) return;
        const t = item.t.find(term => {
          const raw = l.norm(term).replace(/\s+/g, "");
          return raw ? (near(qk, koCanon(raw)) || near(qc, raw)) : false;
        });
        if (t) { result.similar.push(item); result.termOf.set(item, t); }
      });
    }
  }

  return result;
}
