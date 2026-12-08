"""Brief Desk: what to collect from a client for each creative type.

Built from the Dr. Veda briefs (static + AI UGC), the creative brief checklist and the Fastrr Creative service
catalogue (AI Reel tiers, 360° catalogue, static, carousel). The frontend renders the brief form from this data and
the API validates submissions against it, so the two never drift apart.

Field types: text, textarea, url, urls (list of links), select, multi, number, date, toggle (yes/no), checklist.
`asset: True` marks things the KAM has to obtain from the client (logos, drive links...), shown as a checklist.
`show_if` hides a field unless another field has one of the given values.
"""
from __future__ import annotations

PLATFORMS = ["Meta (Instagram + Facebook)", "Instagram only", "Facebook only", "YouTube Shorts", "YouTube",
             "Google Ads", "Amazon / Marketplace", "Website / D2C store", "WhatsApp", "Other"]
LANGUAGES = ["Hindi", "English", "Hinglish", "Tamil", "Telugu", "Kannada", "Malayalam", "Marathi", "Bengali",
             "Gujarati", "Punjabi", "Other"]
SIZES = ["9:16 (Reel / Story)", "4:5 (Feed portrait)", "1:1 (Square)", "16:9 (Landscape)", "1.91:1 (Link ad)"]
ANGLES = ["Front", "Back", "Left side", "Right side", "Top", "Bottom", "Close-up of label / texture",
          "Holding-the-product shot", "360° view / turntable", "Packaging / box"]


def f(key, label, type="text", required=False, section="basics", **kw):
    return {"key": key, "label": label, "type": type, "required": required, "section": section, **kw}


SECTIONS = [
    {"id": "basics", "title": "Basics", "desc": "The product, the campaign and when it goes live."},
    {"id": "assets", "title": "Brand & product assets", "desc": "Ask the client for these before you submit. Google Drive links work best."},
    {"id": "audience", "title": "Audience", "desc": "Who we're talking to."},
    {"id": "format", "title": "Format & specs", "desc": "Where the ads will run and what we hand over."},
    {"id": "creative", "title": "Creative requirements", "desc": "Details that matter for this creative type."},
    {"id": "messaging", "title": "Messaging & copy", "desc": "What the creative needs to say."},
    {"id": "visual", "title": "Visual direction & references", "desc": "How it should look and feel, with examples."},
    {"id": "approvals", "title": "Compliance & approvals", "desc": "Claims, restrictions and who gives the final yes."},
]

COMMON_TOP = [
    f("product_name", "Product name", required=True, placeholder="e.g. Dr. Veda Deep Sleep Roll-On"),
    f("product_links", "Product link(s)", "urls", True, help="The live product page. For combos, add one link per product."),
    f("campaign_name", "Campaign / topic name", placeholder="e.g. Payday sale, Sleep struggle series"),
    f("launch_date", "Creative launch date", "date", help="When the ads need to go live."),
    f("objective", "Campaign objective", "select", True,
      options=["Sales / conversions", "Awareness", "Product launch", "Sale / offer push", "Retargeting",
               "App installs", "Lead generation", "Catalogue / listing"]),

    f("logo", "Brand logo (link)", "url", True, "assets", asset=True, help="PNG or SVG with a transparent background."),
    f("brand_guidelines", "Colour palette / brand guidelines (link)", "url", False, "assets", asset=True),
    f("brand_colors", "Brand colours", "text", False, "assets", placeholder="#1B5E20, #F5F0E6"),
    f("product_media", "Product raw images / videos (Drive link)", "url", True, "assets", asset=True,
      help="Raw shoot files work better than images saved from the website."),
    f("product_angles", "Angles included in the product media", "checklist", False, "assets", options=ANGLES,
      help="Tick what the client has shared. The more angles we have, the more accurately AI can show the product."),
    f("image_source", "Image source", "select", True, "assets",
      options=["Client shoot (raw files)", "Website images", "Web / stock", "AI-generated"]),
    f("product_details_locked", "Product details that must not change", "textarea", False, "assets",
      placeholder="e.g. label text, cap colour, bottle shape, pack size"),

    f("primary_audience", "Primary audience", "textarea", True, "audience",
      placeholder="e.g. women 25-35 in metro cities who struggle to sleep"),
    f("secondary_audience", "Secondary audience", "text", False, "audience"),
    f("competitor_refs", "Competitor references", "urls", False, "audience"),

    f("platforms", "Platform(s)", "multi", True, "format", options=PLATFORMS),
    f("sizes", "Sizes & formats required", "multi", True, "format", options=SIZES,
      help="Each extra size is a separate deliverable unless it's included in the order."),
]

COMMON_BOTTOM = [
    f("key_highlights", "Key highlights / USPs", "textarea", True, "messaging",
      placeholder="One per line: benefits, ingredients, proof points"),
    f("offer", "Offer / pricing to show", "text", False, "messaging",
      placeholder='e.g. MRP ₹699 ₹299 (57% off) | Order Now'),
    f("cta", "Call to action", "text", True, "messaging", placeholder="Shop now / Order now / Learn more"),
    f("mandatory_text", "Mandatory on-screen text / branding", "textarea", False, "messaging",
      placeholder="e.g. \"Sonakshi Sinha's Trusted Brand\" on top in every frame"),
    f("hook_ideas", "Hook / concept ideas from the client", "textarea", False, "messaging"),

    f("design_style", "Design style", "select", False, "visual",
      options=["Brand theme", "Minimal / premium", "Bold / loud", "Lifestyle", "UGC / native", "Festive", "Other"]),
    f("references", "Reference creatives (links)", "urls", True, "visual",
      help="Pinterest pins, Instagram posts or competitor ads. Good references mean fewer revisions."),
    f("elements_highlight", "Elements to highlight", "textarea", False, "visual",
      placeholder="e.g. the product, key benefits, lifestyle shots, before and after"),

    f("compliance", "Compliance & legal (disclaimers, certifications)", "textarea", False, "approvals",
      placeholder="e.g. Apply 10-15 min before bed · Patch test first"),
    f("dos_donts", "Client do's & don'ts", "textarea", False, "approvals"),
    f("approver", "Authorised approver (name + channel)", "text", True, "approvals",
      placeholder="e.g. Priya (Brand manager), WhatsApp"),
]

MODEL_FIELDS = [
    f("model_needed", "Model / person on screen", "select", True, "creative",
      options=["Yes", "No (product only)", "Hands only"]),
    f("model_origin", "Model: Indian or foreign", "select", True, "creative", options=["Indian", "Foreign", "Any"],
      show_if={"model_needed": ["Yes"]}),
    f("model_gender", "Model gender", "select", True, "creative", options=["Female", "Male", "Any", "Both"],
      show_if={"model_needed": ["Yes"]}),
    f("model_age", "Model age range", "text", True, "creative", placeholder="e.g. 25-30",
      show_if={"model_needed": ["Yes"]}),
    f("model_look", "Look, wardrobe & vibe", "text", False, "creative",
      placeholder="e.g. casual creator in comfy night clothes", show_if={"model_needed": ["Yes"]}),
    f("background", "Preferred background / setting", "text", False, "creative", placeholder="e.g. cosy bedroom at night"),
]

TYPES: dict[str, dict] = {
    "ai_ugc": {
        "label": "AI UGC Video", "short": "AI UGC", "kind": "video", "unit": "video", "scene_label": "Scene",
        "desc": "Creator-style AI reels, from script to final video. Vertical 9:16 with a Hindi or English voiceover.",
        "tiers": [
            {"id": "quick", "label": "Quick Cut", "max_sec": 25, "script_approval": False, "hooks": 0, "revisions": 1, "tat": "1-2 working days"},
            {"id": "story", "label": "Story Cut", "max_sec": 35, "script_approval": True, "hooks": 0, "revisions": 1, "tat": "up to 3 working days"},
            {"id": "director", "label": "Director's Cut", "max_sec": 50, "script_approval": True, "hooks": 2, "revisions": 1, "tat": "up to 4 working days"},
            {"id": "studio", "label": "Studio Cut", "max_sec": 60, "script_approval": True, "hooks": 2, "revisions": 2, "tat": "up to 5 working days"},
        ],
        "defaults": {"sizes": ["9:16 (Reel / Story)"], "file_format": "MP4"},
        "fields": [
            f("duration_sec", "Max duration (seconds)", "number", True, "format", min=5, max=60),
            f("file_format", "File format", "select", True, "format", options=["MP4", "MOV"]),
            f("vo_style", "Delivery style", "select", True, "creative",
              options=["Model lip-sync (talks to camera)", "Narration (background VO)", "Mix of both", "No VO (music + text)"],
              help="Lip-sync: the creator speaks to camera. Narration: a voiceover plays over the visuals."),
            f("language", "Language", "select", True, "creative", options=LANGUAGES),
            f("voice", "Voice", "select", False, "creative", options=["Female", "Male", "Match the model"]),
            f("pronunciation", "Brand name pronunciation (for VO)", "text", True, "creative",
              placeholder='e.g. "Doc-tor Vay-da"'),
            f("subtitles", "Subtitles", "toggle", True, "creative"),
            *MODEL_FIELDS,
            f("music", "Background music", "text", False, "creative", placeholder="Mood or a track reference"),
            f("script_direction", "Script direction / story idea", "textarea", False, "creative",
              placeholder="e.g. a relatable 'one more reel' night routine, casual UGC tone, quick jump cuts"),
        ],
    },
    "static": {
        "label": "Static Creative", "short": "Static", "kind": "image", "unit": "creative", "scene_label": "Frame",
        "desc": "A single on-brand design for feed and story ads.",
        "tiers": [],
        "defaults": {"sizes": ["1:1 (Square)", "4:5 (Feed portrait)", "9:16 (Reel / Story)"], "file_format": "JPG"},
        "fields": [
            f("file_format", "File format", "select", True, "format", options=["JPG", "PNG", "WEBP", "PDF"]),
            f("headline", "Main headline / hook", "text", False, "creative", placeholder='"New Pillow. Same Sleep Struggle?"'),
            f("layout_idea", "Layout idea", "select", False, "creative",
              options=["Before / after", "Product hero", "Benefit callouts", "Offer-led", "Testimonial / review",
                       "Comparison", "Lifestyle", "Other"]),
            f("language", "Copy language", "select", True, "creative", options=LANGUAGES),
            *MODEL_FIELDS,
        ],
    },
    "carousel": {
        "label": "Carousel Creative", "short": "Carousel", "kind": "image", "unit": "carousel", "scene_label": "Slide",
        "desc": "A swipeable carousel of up to 5 slides that tells one story.",
        "tiers": [],
        "defaults": {"sizes": ["1:1 (Square)"], "file_format": "JPG"},
        "fields": [
            f("slides", "Slides per carousel", "number", True, "format", min=2, max=10),
            f("file_format", "File format", "select", True, "format", options=["JPG", "PNG"]),
            f("story_flow", "Story flow across slides", "textarea", False, "creative",
              placeholder="Slide 1 hook → 2 problem → 3 product → 4 proof → 5 offer"),
            f("language", "Copy language", "select", True, "creative", options=LANGUAGES),
            *MODEL_FIELDS,
        ],
    },
    "ai_catalogue": {
        "label": "AI Catalogue / 360° Video", "short": "Catalogue", "kind": "video", "unit": "SKU video", "scene_label": "Shot",
        "desc": "AI-made 360° product spins and catalogue-ready product visuals.",
        "tiers": [{"id": "standard", "label": "Standard"}, {"id": "premium", "label": "Premium"}],
        "defaults": {"sizes": ["1:1 (Square)"], "file_format": "MP4"},
        "fields": [
            f("skus", "SKUs / variants to cover", "textarea", True, "creative",
              placeholder="One per line: name, colour/size, SKU code", help="Each SKU is usually one deliverable."),
            f("catalogue_use", "Where the catalogue runs", "multi", True, "creative",
              options=["Meta catalogue ads", "Amazon", "Flipkart", "Myntra / Nykaa", "Website PDP", "Other"]),
            f("duration_sec", "Duration (seconds)", "number", False, "format", min=3, max=30),
            f("file_format", "File format", "select", True, "format", options=["MP4", "GIF", "JPG set", "PNG set"]),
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
    return not cond or all(brief.get(k) in vals for k, vals in cond.items())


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


def missing_fields(ctype: str, brief: dict) -> list[dict]:
    """Required fields still empty (only those currently visible)."""
    return [{"key": fd["key"], "label": fd["label"], "section": fd["section"], "asset": fd.get("asset", False)}
            for fd in type_fields(ctype)
            if fd["required"] and visible(fd, brief)
            and (brief.get(fd["key"]) is None if fd["type"] == "toggle" else _empty(brief.get(fd["key"])))]


def public_catalog() -> dict:
    return {"sections": SECTIONS,
            "types": [{"id": k, **{x: v for x, v in t.items() if x != "fields"}, "fields": type_fields(k)}
                      for k, t in TYPES.items()]}
