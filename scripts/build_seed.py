#!/usr/bin/env python3
"""Build the seed: 120 curated physics formulas from the parent notes, plus
the reviewed-for-syntax extras in content/extra (circuits, digital electronics)."""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORKSPACE = ROOT.parent
SOURCE = WORKSPACE / "物理公式汇总.md"
PRIORITY = WORKSPACE / "复习重点.md"
OUT = ROOT / "src" / "data" / "seed.js"
EXTRA = ROOT / "content" / "extra"
EXTRA_FILES = ["digital-electronics.json", "circuits.json"]
PHYSICS_ADDITIONS = ROOT / "content" / "extra" / "physics-additions.json"
CIRCUIT_ADDITIONS = ROOT / "content" / "extra" / "circuits-additions.json"
CURATION = ROOT / "content" / "curation.json"
SEED_VERSION = "2027-01-01.1"

SELECTED = {
    9: ["F9-01","F9-02","F9-03","F9-04","F9-07","F9-09","F9-12","F9-20","F9-22","F9-24","F9-25","F9-26","F9-30","F9-31","F9-32","F9-34","F9-40","F9-42","F9-44","F9-45"],
    10: ["F10-01","F10-03","F10-07","F10-08","F10-09","F10-10","F10-13","F10-14","F10-20","F10-21","F10-22","F10-23","F10-24","F10-28","F10-29","F10-33","F10-34","F10-36","F10-40","F10-41"],
    11: ["F11-05","F11-06","F11-07","F11-08","F11-11","F11-18","F11-20","F11-25","F11-28","F11-30","F11-31","F11-32","F11-44","F11-56","F11-57","F11-61","F11-63","F11-72","F11-73","F11-78"],
    12: ["F12-03","F12-05","F12-08","F12-10","F12-26","F12-27","F12-29","F12-31","F12-37","F12-39","F12-41","F12-42","F12-45","F12-47","F12-50","F12-53","F12-55","F12-58","F12-65","F12-67"],
    13: ["F13-01","F13-03","F13-07","F13-09","F13-11","F13-15","F13-17","F13-18","F13-25","F13-26","F13-27","F13-30","F13-31","F13-37","F13-38","F13-39","F13-44","F13-45","F13-52","F13-55"],
    14: ["F14-11","F14-12","F14-13","F14-14","F14-16","F14-17","F14-18","F14-20","F14-21","F14-22","F14-24","F14-25","F14-26","F14-30","F14-31","F14-32","F14-33","F14-34","F14-36","F14-37"],
}
HIGH_RISK = {"F9-20","F9-22","F9-40","F9-45","F10-24","F10-28","F10-33","F10-40","F10-41","F11-20","F11-25","F11-30","F11-32","F11-44","F11-56","F11-63","F11-72","F11-78","F12-39","F12-50","F13-30","F13-44","F14-24"}
TAGS = {
    9: ["机械振动","电磁振荡"],
    10: ["机械波","电磁波"],
    11: ["波动光学","干涉","衍射","偏振"],
    12: ["气体动理论","热学"],
    13: ["热力学","热学"],
    14: ["狭义相对论","近代物理"],
}
CONDITION_FALLBACK = {
    "F10-08": "平面简谐波；$\\omega=2\\pi/T=2\\pi\\nu$ 为角频率与周期、频率的普遍关系，$\\lambda=uT$ 中 $u$ 为波速、$T$ 为周期。",
    "F10-21": "平面简谐波在介质中传播；对一个周期取平均。",
    "F10-22": "平面简谐波在介质中传播；S 取垂直于波传播方向的面积。",
    "F10-23": "平面简谐波在介质中传播；S 取垂直于波传播方向的面积，并取平均能流。",
}

ids = [fid for ch in sorted(SELECTED) for fid in SELECTED[ch]]
assert len(ids) == len(set(ids)) == 120

text = SOURCE.read_text(encoding="utf-8")
items, current = [], None
chapter, section = "", ""
for line in text.splitlines():
    if line.startswith("# 第"):
        chapter = re.sub(r"（[^（）]*）\s*$", "", line.lstrip("# ").strip())
    elif line.startswith("## ") and not line.startswith("### "):
        section = line[3:].strip()
    m = re.match(r"### (F\d+-\d+) (.+)", line)
    if m:
        if current: items.append(current)
        current = {"id": m.group(1), "title": m.group(2).strip(), "chapter": chapter,
                   "section": section, "formula": "", "symbols": "", "conditions": "", "source": ""}
        continue
    if current is not None:
        for label, field in [("公式", "formula"), ("符号与单位", "symbols"), ("适用条件", "conditions"), ("来源", "source")]:
            mm = re.match(r"- \*\*" + label + r"\*\*：(.*)$", line)
            if mm: current[field] = mm.group(1).strip()
if current: items.append(current)
by_id = {it["id"]: it for it in items}
missing = [fid for fid in ids if fid not in by_id]
assert not missing, missing
result = []
for order, fid in enumerate(ids):
    it = by_id[fid]
    ch = int(fid[1:].split("-")[0])
    parts = [p.strip() for p in re.split(r"；", it["formula"]) if p.strip()]
    maths = []
    for part in parts:
        found = re.findall(r"\$([^$]+)\$", part)
        maths.extend(x.strip() for x in found)
    if not maths:
        found = re.findall(r"\$([^$]+)\$", it["formula"])
        maths = [x.strip() for x in found]
    assert maths, fid
    accepted = list(dict.fromkeys(maths))
    # KaTeX 0.16 不接受 \, 后直接跟 ^ 上标（F14-34 的「2 n」），补一个空组 {} 使其可解析。
    accepted = [x.replace("2\\,^{1}_{0}\\mathrm{n}", "2\\,{}^{1}_{0}\\mathrm{n}") for x in accepted]
    conditions = it["conditions"] or CONDITION_FALLBACK.get(fid, "")
    assert conditions, fid
    source = it["source"]
    if not it["conditions"] and fid in CONDITION_FALLBACK:
        source += "；适用条件据同节上下文补全"
    result.append({
        "id": fid,
        "title": it["title"],
        "aliases": [],
        "subject": "物理",
        "course": "大学物理（下册）",
        "chapter": it["chapter"],
        "section": it["section"],
        "tags": TAGS[ch],
        "latex": accepted[0],
        "acceptedLatex": accepted,
        "symbols": it["symbols"],
        "conditions": conditions,
        "derivation": "",
        "commonMistakes": "",
        "example": "",
        "source": source,
        "auditStatus": "checked",
        "highRisk": fid in HIGH_RISK,
        "version": 1,
        "order": order,
        "isSeed": True,
        "updatedAt": "2026-12-25T00:00:00.000Z",
    })

# 追加 GPT 整理稿转换的公式（数电 25 + 电路 57）。这些条目全部保持待复核状态。
for name in EXTRA_FILES:
    extras = json.loads((EXTRA / name).read_text(encoding="utf-8"))
    for it in extras:
        assert it["id"] not in {x["id"] for x in result}, it["id"]
        assert it["latex"] and it["symbols"] and it["conditions"] and it["source"], it["id"]
        assert it["auditStatus"] == "pending" and it["isSeed"] is True, it["id"]
    result.extend(extras)

# 追加按用户反馈新增的完整物理条目（内容见 content/extra/physics-additions.json）。
additions = json.loads(PHYSICS_ADDITIONS.read_text(encoding="utf-8"))
for it in additions:
    assert it["id"] not in {x["id"] for x in result}, it["id"]
    assert it["latex"] and it["symbols"] and it["conditions"] and it["source"], it["id"]
    assert it["auditStatus"] == "pending" and it["isSeed"] is True, it["id"]
    assert it["enrichmentLevel"] == "deep", it["id"]
anchor = next(i for i, x in enumerate(result) if x["id"] == "F13-55")
for offset, it in enumerate(additions, start=1):
    result.insert(anchor + offset, it)
# 追加按用户提供内容新增的 6 条电路公式（content/extra/circuits-additions.json）。
circuit_additions = json.loads(CIRCUIT_ADDITIONS.read_text(encoding="utf-8"))
for it in circuit_additions:
    assert it["id"] not in {x["id"] for x in result}, it["id"]
    assert it["latex"] and it["symbols"] and it["conditions"] and it["source"], it["id"]
    assert it["auditStatus"] == "pending" and it["isSeed"] is True, it["id"]
    assert it["enrichmentLevel"] == "deep", it["id"]
result.extend(circuit_additions)
for idx, item in enumerate(result):
    item["order"] = idx

assert len(result) == len({x["id"] for x in result}) == 209, len(result)

# 合并人工校对/知识补全稿（content/curation.json，由 scripts/make_curation.mjs 生成）。
# 纠错字段：标题去 LaTeX 源码、拆分混装写法、只保留同条件等价写法。
curation = json.loads(CURATION.read_text(encoding="utf-8"))
cur_entries = curation["entries"]
by_result = {x["id"]: x for x in result}
unknown = [k for k in cur_entries if k not in by_result]
assert not unknown, unknown
for fid, patch in cur_entries.items():
    item = by_result[fid]
    before_title = item["title"]
    for key, value in patch.items():
        assert key in item or key in {"intuition","equivNotes","memoryTip","related","enrichmentLevel","quizEnabled","aiReview","aiReviewedAt"}, (fid, key)
        item[key] = value
    if item["title"] != before_title:
        item["source"] += "；标题/写法已按课程资料与通行定义在 2026-12-25 纠正（原题名：" + before_title + "）"
    item["updatedAt"] = curation["generatedAt"]

for item in result:
    assert "$" not in item["title"], ("LaTeX 源码残留在标题", item["id"], item["title"])
    assert item["acceptedLatex"] and item["latex"] in item["acceptedLatex"], item["id"]
    assert "quizEnabled" in item or True
    assert item.get("intuition") and item.get("memoryTip") and item.get("equivNotes"), item["id"]
assert len(result) == 209

meta = {
    "name": "拾式内置公式库 · 物理 / 电路 / 数字电子技术",
    "count": len(result),
    "source": "物理：物理公式汇总.md / 复习重点.md；电路：电路整理/电路习题模板.md；数电：数电整理/复习重点.docx",
    "curatedAt": "2027-01-01",
    "seedVersion": SEED_VERSION,
    "auditNote": "物理 120 条逐条对照课程资料；电路 57 条、数字电子技术 25 条由 GPT 整理稿转换，未经教材逐条对照或教师复核，统一标为「待复核」。2026-12-25 本轮已用脚本与人工校对修正：7 个标题中的 LaTeX 源码、混装的多种公式写法（只保留主式，其余不再列为等价写法），并为全部条目补基础提示、约 20 条重点条目补写精讲草稿。2026-12-25 第二轮按反馈逐条核对 202 条标题与主式，修正名式不符的主式并补充 45 条物理条目的直观理解/易错点；概念条目 F9-12 标为仅阅读不出题。精讲据课程资料与通行教材定义整理，不是教材原文引用，未经第二人独立复核；2026-12-26 已按用户提供的逐条复核结果（202条中189条needs_fix、13条pass）应用标题/主式/讲解修订；复核由外部模型完成，尚未由第二人逐条人工确认。其余基础条目推导/例题/常见错误仍可能为空，需继续补充。2026-12-29 按用户反馈新增独立条目 F13-56 理想气体的熵变（由库内熵的定义式、理想气体状态方程与热力学第一定律推导整理，标为待复核），未纳入 2026-12-26 的逐条 AI 复核结果。2027-01-01 按用户提供并校对后的内容新增 6 条电路公式（CIR-11-01 至 CIR-16-01：RLC 串联谐振角频率、对称三相电路有功功率、非正弦周期电流有效值、拉普拉斯变换微分性质、节点电压方程矩阵形式、二端口网络传输参数方程），统一标为待复核，未纳入任何既往逐条复核结果。",
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text("// AUTO-GENERATED by scripts/build_seed.py. Do not edit by hand.\n// 来源：物理（工作区《物理公式汇总.md》《复习重点.md》）；电路与数字电子技术（content/extra/*.json，源自用户提供的 GPT 整理稿）。\nexport const SEED_META = " + json.dumps(meta, ensure_ascii=False, indent=2) + ";\n\nexport const SEED_FORMULAS = " + json.dumps(result, ensure_ascii=False, indent=2) + ";\n", encoding="utf-8")
print(f"wrote src/data/seed.js with {len(result)} formulas, {sum(1 for x in result if x['highRisk'])} high-risk, {sum(1 for x in result if x['auditStatus'] == 'pending')} pending")
