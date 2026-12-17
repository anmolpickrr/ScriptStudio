"""Brief Desk: what to collect from a client for each creative type.

Built from the Dr. Veda briefs (static + AI UGC), the creative brief checklist and the Fastrr Creative service
catalogue (AI Reel tiers, 360° catalogue, static, carousel). The frontend renders the brief form from this data and
the API validates submissions against it, so the two never drift apart.

Field types: text, textarea (light formatting: - bullets, **bold**, ==highlight==, {red}colour{/}, ## sections),
palette ({primary: [hex], secondary: [hex]}), url, urls (list of links), select, multi, number, date, toggle (yes/no), checklist.
`asset: True` marks things the KAM has to obtain from the client (logos, drive links...), shown as a checklist.
`show_if` hides a field unless another field has one of the given values.
"""
from __future__ import annotations

import re

# Which formats each platform takes. A type then narrows the platforms (and a package can add one, e.g. YouTube for
# the Studio Cut), and the format list follows the chosen platform, so the two can never disagree.
PLATFORM_FORMATS = {
    "Meta (Instagram + Facebook)": ["9:16 (Reel / Story)", "4:5 (Feed portrait)", "1:1 (Square)"],
    "Instagram only": ["9:16 (Reel / Story)", "4:5 (Feed portrait)", "1:1 (Square)"],
    "Facebook only": ["4:5 (Feed portrait)", "1:1 (Square)", "9:16 (Reel / Story)"],
    "YouTube Shorts": ["9:16 (Reel / Story)"],
    "YouTube": ["16:9 (Landscape)"],
    "Google Ads": ["1:1 (Square)", "4:5 (Feed portrait)", "16:9 (Landscape)"],
    "Amazon / Marketplace": ["1:1 (Square)"],
    "Website / D2C store": ["16:9 (Landscape)", "1:1 (Square)", "4:5 (Feed portrait)"],
    "WhatsApp": ["9:16 (Reel / Story)", "1:1 (Square)"],
}
PLATFORMS = list(PLATFORM_FORMATS)
LANGUAGES = ["Hindi", "English", "Hinglish", "Other"]
SIZES = ["9:16 (Reel / Story)", "4:5 (Feed portrait)", "1:1 (Square)", "16:9 (Landscape)"]
ANGLES = ["Front", "Back", "Left side", "Right side", "Top", "Bottom", "Close-up of label / texture",
          "Holding-the-product shot", "360° view / turntable", "Packaging / box"]
CTAS = ["Shop now", "Order now", "Buy now", "Learn more", "Claim offer", "Other"]
CUSTOM_SIZE = "Custom size"  # always offered last; the exact size then goes in custom_size
RAW = "Use raw assets"
WEBSITE = "Use only website assets"


def f(key, label, type="text", required=False, section="basics", **kw):
    return {"key": key, "label": label, "type": type, "required": required, "section": section, **kw}


SECTIONS = [
    {"id": "basics", "title": "Basics", "desc": "The product and what the campaign is for."},
    {"id": "assets", "title": "Brand & product assets", "desc": "What the client needs to share. Google Drive links work best."},
    {"id": "format", "title": "Format & specs", "desc": "Where it runs and the size we deliver."},
    {"id": "creative", "title": "Creative requirements", "desc": "Voice, model and the idea behind the creative."},
    {"id": "messaging", "title": "Message", "desc": "What the creative must say."},
    {"id": "visual", "title": "Look & references", "desc": "A style and a few examples. Good references mean fewer revisions."},
    {"id": "approvals", "title": "Rules & sign-off", "desc": "Anything we must or must not say, and who approves."},
]

COMMON_TOP = [
    f("product_name", "Product name", required=True, placeholder="e.g. Dr. Veda Deep Sleep Roll-On"),
    f("product_links", "Product link(s)", "urls", True, help="The live product page. For combos, add one link per product."),
    f("objective", "Campaign objective", "select", True,
      options=["Sales / conversions", "Awareness", "Product launch", "Offer push", "Retargeting", "Catalogue / listing"]),
    f("campaign_name", "Campaign / topic name", placeholder="e.g. Payday sale, Sleep struggle series"),
    f("launch_date", "Go-live date", "date"),

    f("logo", "Brand logo (link)", "url", True, "assets", asset=True, help="PNG or SVG with a transparent background."),
    f("brand_guidelines", "Colour palette / brand guidelines (link)", "url", False, "assets", asset=True),
    f("brand_colors", "Brand colours", "palette", False, "assets",
      help="Add the primary and secondary colours, or pull them from a palette or brand file."),
    f("media_source", "Product visuals", "select", True, "assets", options=[RAW, WEBSITE], default=RAW,
      help="Raw shoot files give much better results than images saved from the website."),
    f("product_media", "Product raw images / videos (Drive link)", "url", True, "assets", asset=True,
      show_if={"media_source": [RAW]}),
    f("product_angles", "Angles included in the product media", "checklist", False, "assets", options=ANGLES,
      show_if={"media_source": [RAW]}, help="Tick what the client has shared. More angles let AI show the product accurately."),
    f("product_details_locked", "Product details that must not change", "text", False, "assets",
      placeholder="e.g. label text, cap colour, bottle shape"),

]


def format_fields(platforms: list[str], formats: list[str], tier_options: dict | None = None) -> list[dict]:
    """One platform and one format; the format choices follow the platform (and the type's allowed formats)."""
    return [
        f("platforms", "Platform", "select", True, "format", options=platforms, tier_options=tier_options or {},
          default=platforms[0]),
        f("sizes", "Format", "select", True, "format", options=[*formats, CUSTOM_SIZE], depends_on="platforms",
          option_map={p: [*[x for x in PLATFORM_FORMATS[p] if x in formats], CUSTOM_SIZE] for p in platforms},
          help="Only the formats that suit the chosen platform are shown. Pick Custom size for anything else."),
        f("custom_size", "Custom size", "text", True, "format", show_if={"sizes": [CUSTOM_SIZE]},
          placeholder="e.g. 1080 × 1350 px, or 2:3", help="Width × height in pixels, or a ratio."),
    ]

COMMON_BOTTOM = [
    f("key_highlights", "Key highlights / USPs", "textarea", True, "messaging",
      placeholder="One per line: benefits, ingredients, proof points"),
    f("offer", "Offer / price to show", "text", False, "messaging", placeholder="e.g. MRP ₹699 ₹299 (57% off)"),
    f("cta", "Call to action", "select", True, "messaging", options=CTAS, default="Shop now"),
    f("cta_other", "Your call to action", "text", True, "messaging", show_if={"cta": ["Other"]}),
    f("mandatory_text", "Must-show text", "text", False, "messaging",
      placeholder="e.g. \"Sonakshi Sinha's Trusted Brand\" in every frame"),

    f("design_style", "Style", "select", False, "visual",
      options=["Brand theme", "Minimal / premium", "Bold / loud", "Lifestyle", "UGC / native", "Festive"]),
    f("references", "Reference creatives (links)", "urls", False, "visual",
      help="Instagram posts, competitor ads or Pinterest pins."),

    f("rules", "Claims, disclaimers, do's & don'ts", "textarea", False, "approvals",
      placeholder="e.g. Don't say 'cure'. Show 'Patch test first'. No competitor names."),
    f("approver", "Who approves on the client side", "text", True, "approvals",
      placeholder="e.g. Priya (Brand manager)", help="Filled in from the client's contact. Change it if someone else signs off."),
]

STYLES = ["Human / UGC style", "Cartoon / animated character", "Human + cartoon character", "AI avatar",
          "Product-focused / lifestyle", "Other / custom direction"]
STYLE_FIELDS = [
    f("creative_style", "Character & style", "multi", False, "creative", options=STYLES,
      help="Pick one or more. Mixing is fine."),
    f("creative_style_other", "Describe the style", "text", True, "creative",
      show_if={"creative_style": ["Other / custom direction"]}, placeholder="e.g. claymation mascot, anime-style host"),
]

MODEL_FIELDS = [
    f("model_needed", "Model / person on screen", "select", True, "creative",
      options=["Yes", "No (product only)", "Hands only"]),
    f("model_origin", "Model", "select", True, "creative", options=["Indian", "Foreign"], default="Indian",
      show_if={"model_needed": ["Yes"]}),
    f("model_gender", "Gender", "select", True, "creative", options=["Female", "Male", "Male + Female"],
      show_if={"model_needed": ["Yes"]}),
    f("model_age", "Age range", "select", True, "creative", options=["18-24", "25-34", "35-44", "45+"],
      show_if={"model_needed": ["Yes"]}),
    f("model_look", "Look, wardrobe & vibe", "text", False, "creative",
      placeholder="e.g. casual creator in comfy night clothes", show_if={"model_needed": ["Yes"]}),
]

LANGUAGE_FIELDS = [
    f("language", "Language", "select", True, "creative", options=LANGUAGES, default="Hinglish"),
    f("language_other", "Which language?", "text", True, "creative", show_if={"language": ["Other"]}),
]

TYPES: dict[str, dict] = {
    "ai_ugc": {
        "label": "AI UGC Video", "short": "AI UGC", "kind": "video", "unit": "video", "scene_label": "Scene",
        "desc": "Creator-style AI reels, from script to final video.",
        "tiers": [
            {"id": "quick", "label": "Quick Cut", "max_sec": 25, "script_approval": False, "hooks": 0, "revisions": 1, "tat": "1-2 working days"},
            {"id": "story", "label": "Story Cut", "max_sec": 35, "script_approval": True, "hooks": 0, "revisions": 1, "tat": "up to 3 working days"},
            {"id": "director", "label": "Director's Cut", "max_sec": 50, "script_approval": True, "hooks": 2, "revisions": 1, "tat": "up to 4 working days"},
            {"id": "studio", "label": "Studio Cut", "max_sec": 60, "script_approval": True, "hooks": 2, "revisions": 2, "tat": "up to 5 working days"},
            {"id": "custom", "label": "Custom", "script_approval": True, "hooks": 0, "revisions": 1, "tat": "as agreed with the client",
             "desc": "Set the length yourself"},
        ],
        "defaults": {"sizes": "9:16 (Reel / Story)"}, "fixed": {"file_format": "MP4"},
        "fields": [
            *format_fields(["Meta (Instagram + Facebook)", "Instagram only", "Facebook only", "YouTube Shorts", "WhatsApp", "YouTube"],
                           ["9:16 (Reel / Story)", "4:5 (Feed portrait)", "16:9 (Landscape)"], {"YouTube": ["studio", "custom"]}),
            # a Custom package has no set length, so the brief asks for it
            f("duration_sec", "Video length (seconds)", "number", True, "format", min=5, max=300, show_if={"package": ["custom"]},
              placeholder="e.g. 40", help="The longest the final video should run."),
            f("vo_style", "Delivery style", "select", True, "creative",
              options=["Model lip-sync (talks to camera)", "Narration (background VO)", "Mix of both", "No VO (music + text)"]),
            *LANGUAGE_FIELDS,
            *STYLE_FIELDS,
            *MODEL_FIELDS,
            f("voice", "Voice", "select", True, "creative", options=["Female", "Male", "Male + Female"],
              show_if={"model_needed": ["No (product only)", "Hands only"]},
              help="With a model on screen, the voice follows the model's gender."),
            f("pronunciation", "Brand name pronunciation (for VO)", "text", True, "creative", audio=True,
              placeholder='e.g. "Doc-tor Vay-da"', help="Type it the way it sounds, or record it."),
            f("subtitles", "Subtitles", "toggle", True, "creative"),
            f("subtitle_language", "Subtitle language", "select", False, "creative", show_if={"subtitles": [True]},
              options=["Same as the voiceover", *LANGUAGES], default="Same as the voiceover",
              help="Left blank, subtitles follow the voiceover language."),
            f("subtitle_language_other", "Which subtitle language?", "text", True, "creative",
              show_if={"subtitles": [True], "subtitle_language": ["Other"]}, placeholder="e.g. Tamil"),
            f("music", "Background music", "text", False, "creative", placeholder="Mood or a track reference"),
            f("script_direction", "Creative direction", "textarea", False, "creative", audio=True,
              placeholder="e.g. a relatable 'one more reel' night routine, casual UGC tone, quick jump cuts",
              help="Type, or tap the mic and talk. We tidy it up as you go; edit anything before you submit."),
        ],
    },
    "static": {
        "label": "Static Creative", "short": "Static", "kind": "image", "unit": "creative", "scene_label": "Frame",
        "desc": "A single on-brand design for feed and story ads.",
        "tiers": [],
        "defaults": {"sizes": "4:5 (Feed portrait)"},
        "fields": [
            *format_fields(["Meta (Instagram + Facebook)", "Instagram only", "Facebook only", "Google Ads",
                            "Amazon / Marketplace", "Website / D2C store", "WhatsApp"], SIZES),
            f("file_format", "File format", "select", True, "format", options=["JPG", "PNG"], default="JPG"),
            f("headline", "Main headline / hook", "text", False, "creative", placeholder='"New Pillow. Same Sleep Struggle?"'),
            f("layout_idea", "Layout idea", "select", False, "creative",
              options=["Before / after", "Product hero", "Benefit callouts", "Offer-led", "Testimonial / review",
                       "Comparison", "Lifestyle", "Other"]),
            *LANGUAGE_FIELDS,
            *STYLE_FIELDS,
            *MODEL_FIELDS,
            f("script_direction", "Creative direction", "textarea", False, "creative", audio=True,
              help="Type, or tap the mic and talk. We tidy it up as you go; edit anything before you submit."),
        ],
    },
    "carousel": {
        "label": "Carousel Creative", "short": "Carousel", "kind": "image", "unit": "carousel", "scene_label": "Slide",
        "desc": "A swipeable carousel of up to 5 slides that tells one story.",
        "tiers": [],
        "defaults": {"sizes": "1:1 (Square)"},
        "fields": [
            *format_fields(["Meta (Instagram + Facebook)", "Instagram only", "Facebook only"], ["1:1 (Square)", "4:5 (Feed portrait)"]),
            f("slides", "Slides per carousel", "number", True, "format", min=2, max=10),
            f("file_format", "File format", "select", True, "format", options=["JPG", "PNG"], default="JPG"),
            f("story_flow", "Story flow across slides", "textarea", False, "creative",
              placeholder="Slide 1 hook → 2 problem → 3 product → 4 proof → 5 offer"),
            *LANGUAGE_FIELDS,
            *STYLE_FIELDS,
            *MODEL_FIELDS,
            f("script_direction", "Creative direction", "textarea", False, "creative", audio=True,
              help="Type, or tap the mic and talk. We tidy it up as you go; edit anything before you submit."),
        ],
    },
    "ai_catalogue": {
        "label": "AI Catalogue / 360° Video", "short": "Catalogue", "kind": "video", "unit": "SKU video", "scene_label": "Shot",
        "desc": "AI-made 360° product spins and catalogue-ready product visuals.",
        "tiers": [{"id": "standard", "label": "Standard"}, {"id": "premium", "label": "Premium"}],
        "defaults": {"sizes": "1:1 (Square)"}, "fixed": {"file_format": "MP4"},
        "fields": [
            *format_fields(["Meta (Instagram + Facebook)", "Amazon / Marketplace", "Website / D2C store", "Instagram only"],
                           ["1:1 (Square)", "4:5 (Feed portrait)", "9:16 (Reel / Story)"]),
            f("skus", "SKUs / variants to cover", "textarea", True, "creative",
              placeholder="One per line: name, colour/size, SKU code", help="Each SKU is usually one deliverable."),
            f("background", "Background", "select", True, "creative",
              options=["Plain white", "Brand colour", "Lifestyle scene", "Gradient", "Transparent"]),
            f("rotation", "Rotation / motion", "select", False, "creative",
              options=["Full 360° turn", "Partial turn", "Zoom to details", "Exploded / ingredients"]),
            f("text_overlays", "Text overlays (price, features)", "textarea", False, "creative"),
            f("model_needed", "Model / hands", "select", False, "creative", options=["No (product only)", "Hands only", "Yes"]),
        ],
    },
}


def type_fields(ctype: str) -> list[dict]:
    t = TYPES[ctype]
    return [*COMMON_TOP, *t["fields"], *COMMON_BOTTOM]


def visible(field: dict, brief: dict) -> bool:
    cond = field.get("show_if")
    def hit(v, vals):  # a multi-select matches when any picked value is listed
        return any(x in vals for x in v) if isinstance(v, list) else v in vals
    return not cond or all(hit(brief.get(k), vals) for k, vals in cond.items())


def _empty(v) -> bool:
    if v is None:
        return True
    if isinstance(v, str):
        return not v.strip()
    if isinstance(v, list):
        return not [x for x in v if (x.strip() if isinstance(x, str) else x)]
    if isinstance(v, dict):
        return not v
    return False


LINK = re.compile(r"^(https?://[^\s/]+\.[^\s]+|[^\s/:]+\.[^\s/]+/[^\s]+)$", re.I)  # full link, or domain + path
BARE_SITE = re.compile(r"^(https?://)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+/?$", re.I)


def valid_value(fd: dict, v) -> bool:
    """Whether an answer is usable for this field: link fields need a full http(s) link, and a text answer
    that is only a web address (e.g. "tata.cars/" in the pronunciation field) isn't an answer."""
    if _empty(v):
        return False
    if fd["type"] == "url":
        return isinstance(v, str) and bool(LINK.match(v.strip()))
    if fd["type"] == "urls":
        return isinstance(v, list) and any(isinstance(x, str) and LINK.match(x.strip()) for x in v)
    if fd["type"] in ("text", "textarea") and isinstance(v, str):
        return not BARE_SITE.match(v.strip())
    return True


def _filled(fd: dict, brief: dict) -> bool:
    if fd["type"] == "toggle":
        return brief.get(fd["key"]) is not None
    if fd.get("audio") and brief.get(fd["key"] + "_audio"):
        return True  # a voice note counts as an answer
    return valid_value(fd, brief.get(fd["key"]))


def missing_fields(ctype: str, brief: dict) -> list[dict]:
    """Required fields still empty (only those currently visible)."""
    return [{"key": fd["key"], "label": fd["label"], "section": fd["section"], "asset": fd.get("asset", False)}
            for fd in type_fields(ctype)
            if fd["required"] and visible(fd, brief) and not _filled(fd, brief)]


def specs(ctype: str, tier: str) -> dict:
    """Values that follow from the creative type and package, so nobody has to type them."""
    t = TYPES[ctype]
    out = dict(t.get("fixed", {}))
    tr = next((x for x in t["tiers"] if x["id"] == tier), None)
    if tr and tr.get("max_sec"):
        out["duration_sec"] = tr["max_sec"]
    return out


def defaults(ctype: str) -> dict:
    out = {fd["key"]: fd["default"] for fd in type_fields(ctype) if "default" in fd}
    return {**out, **TYPES[ctype].get("defaults", {})}


def options_for(fd: dict, tier: str, brief: dict) -> list[str]:
    """The choices a select offers right now: narrowed by package (tier_options) and by another field (option_map)."""
    opts = [o for o in fd.get("options", []) if o not in (fd.get("tier_options") or {}) or tier in fd["tier_options"][o]]
    if fd.get("option_map"):
        opts = [o for o in fd["option_map"].get(brief.get(fd["depends_on"], ""), []) if o in opts]
    return opts


def derive(ctype: str, tier: str, brief: dict) -> dict:
    """Fill the automatic values: fixed specs, duration from the package, voice from the model, and a platform and
    format that fit each other, the type and the package."""
    b = {**brief, **specs(ctype, tier)}
    if tier:
        b["package"] = tier  # lets a field depend on the package (e.g. the Custom package asks for the length)
    for fd in type_fields(ctype):
        if fd["type"] == "select" and (fd.get("option_map") or fd.get("tier_options")):
            opts = options_for(fd, tier, b)
            cur = b.get(fd["key"])
            if isinstance(cur, list):
                cur = cur[0] if cur else ""
            real = [o for o in opts if o != CUSTOM_SIZE]  # Custom size is never picked automatically
            b[fd["key"]] = cur if cur in opts else (real[0] if len(real) == 1 or (cur and real) else "")
    if b.get("model_needed") == "Yes" and b.get("model_gender") and any(fd["key"] == "voice" for fd in type_fields(ctype)):
        b["voice"] = b["model_gender"]
    return b


def public_catalog() -> dict:
    return {"sections": SECTIONS,
            "types": [{"id": k, **{x: v for x, v in t.items() if x != "fields"}, "fields": type_fields(k)}
                      for k, t in TYPES.items()]}
