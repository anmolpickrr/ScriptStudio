from app.desk import catalog, polish


def m(o, ln, rep, cat="TYPOS"):
    return {"offset": o, "length": ln, "replacements": [{"value": rep}], "rule": {"category": {"id": cat}}}


def test_apply_fixes_typos_and_keeps_formatting():
    text = "## Hook\n- teh girl **is happy** and she dont stop"
    r = {"language": {"detectedLanguage": {"code": "en-GB"}},
         "matches": [m(10, 3, "the"), m(40, 4, "doesn't", "GRAMMAR"), m(0, 3, "#"), m(18, 2, "**"), m(14, 4, "lady", "STYLE")]}
    out, n = polish.apply(text, r)
    assert out == "## Hook\n- the girl **is happy** and she doesn't stop" and n == 2


def test_non_english_left_alone():
    assert polish.apply("yeh product bahut accha hai", {"language": {"detectedLanguage": {"code": "hi"}}, "matches": [m(0, 3, "Yes")]})[0] == "yeh product bahut accha hai"


def test_offline_returns_text(monkeypatch):
    monkeypatch.setattr(polish, "check", lambda t: (_ for _ in ()).throw(OSError("down")))
    assert polish.polish("helo") == ("helo", 0)
    monkeypatch.setenv("DESK_POLISH", "off")
    assert polish.polish("helo") == ("helo", 0)


def test_style_field_and_multi_show_if():
    fields = {f["key"]: f for f in catalog.type_fields("ai_ugc")}
    assert "creative_style" in fields
    other = fields["creative_style_other"]
    assert catalog.visible(other, {"creative_style": ["AI avatar", "Other / custom direction"]})
    assert not catalog.visible(other, {"creative_style": ["AI avatar"]})
    miss = [x["key"] for x in catalog.missing_fields("ai_ugc", {"creative_style": ["Other / custom direction"]})]
    assert "creative_style_other" in miss and "creative_style" not in miss
