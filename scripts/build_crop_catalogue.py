"""Build the crop catalogue (about 1,200 crops) from the World Agricultural Master
Catalogue and generate a SQL data migration.

Steps
  1. clean names (qualifiers, broken PDF lines, capitalisation)
  2. merge synonyms (pigeon pea = red gram = tur ...) and keep them as search aliases
  3. keep the app's original 25 crop ids so existing listings/prices keep working
  4. tag: blocked (illegal in India without licence), permit, toxic, invasive
  5. assign category, allowed units and an "India common" rank
  6. find a photo per crop on Wikipedia/Wikimedia Commons (cached in crop_images.json)

Usage:
  python scripts/build_crop_catalogue.py            # uses supabase/data/catalogue_raw.json
  python scripts/build_crop_catalogue.py --no-images
Writes: supabase/data/crops.json, supabase/data/crop_images.json,
        supabase/migrations/20261201000007_crop_catalogue_data.sql
"""
import argparse
import json
import pathlib
import re
import time

import httpx

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "supabase" / "data"
MIGRATION = ROOT / "supabase" / "migrations" / "20261201000007_crop_catalogue_data.sql"
UA = {"User-Agent": "AgriConnectCatalogue/1.0 (https://github.com/joel220013-sys/agriconnectAI; crop photo lookup) httpx"}

# catalogue section number -> (category slug, default unit, allowed units, photo search hint)
BULK = ["quintal", "kg", "tonne"]
FRESH = ["kg", "quintal", "tonne"]
SECTIONS = {
    1: ("cereal", "quintal", BULK, "grain"), 2: ("pulse", "quintal", BULK, "legume"),
    3: ("root_tuber", "quintal", FRESH, "plant"), 4: ("leafy", "kg", ["kg", "bunch", "quintal"], "vegetable"),
    5: ("fruiting_veg", "quintal", FRESH, "vegetable"), 6: ("vegetable", "quintal", FRESH, "vegetable"),
    7: ("fruit", "quintal", FRESH + ["dozen", "piece"], "fruit"), 8: ("citrus", "quintal", FRESH + ["dozen"], "citrus fruit"),
    9: ("fruit", "quintal", FRESH, "fruit"), 10: ("nut_seed", "quintal", BULK, "plant"),
    11: ("spice", "quintal", BULK, "spice plant"), 12: ("oilseed", "quintal", BULK, "plant"),
    13: ("sugar", "tonne", ["tonne", "quintal"], "plant"), 14: ("fibre", "quintal", BULK, "fibre plant"),
    15: ("beverage", "quintal", BULK, "plant"), 16: ("medicinal", "kg", ["kg", "quintal"], "medicinal plant"),
    17: ("aromatic", "kg", ["kg", "quintal"], "plant"), 18: ("flower", "kg", ["kg", "bunch", "stem", "piece"], "flower"),
    19: ("ornamental", "pot", ["pot", "piece"], "plant"), 20: ("fodder", "tonne", ["tonne", "quintal", "kg"], "forage plant"),
    21: ("mushroom", "kg", ["kg", "quintal"], "mushroom"), 22: ("aquatic", "kg", ["kg", "quintal", "tonne"], "plant"),
    23: ("plantation", "quintal", BULK, "plant"), 24: ("timber", "cubic_ft", ["cubic_ft", "piece", "tonne"], "tree"),
    25: ("dye", "kg", ["kg", "quintal"], "plant"), 26: ("bioenergy", "tonne", ["tonne", "quintal"], "plant"),
    27: ("nursery", "piece", ["piece"], "plant"), 28: ("microgreen", "kg", ["kg", "piece"], "food"),
    29: ("indigenous", "kg", ["kg", "quintal"], "plant"), 30: ("regulated", "kg", ["kg", "quintal"], "plant"),
}

# the app's original crops: catalogue name -> existing id (names/units kept as they are)
EXISTING = {
    "asian rice": "rice", "wheat": "wheat", "maize": "maize", "finger millet": "ragi", "sorghum": "jowar",
    "tomato": "tomato", "onion": "onion", "potato": "potato", "chilli pepper": "green_chilli", "chilli": "dry_chilli",
    "white cabbage": "cabbage", "turmeric": "turmeric", "black pepper": "pepper", "cotton": "cotton",
    "sugarcane": "sugarcane", "arecanut": "arecanut", "coconut": "coconut", "coffee": "coffee", "groundnut": "groundnut",
    "soybean": "soybean", "sunflower": "sunflower", "pigeon pea": "tur", "mung bean": "moong", "banana": "banana", "mango": "mango",
}

# alias -> canonical (synonyms inside the catalogue, plus spelling variants)
SYNONYMS = {
    "peanut": "groundnut", "peanut/groundnut": "groundnut", "red gram": "pigeon pea", "green gram": "mung bean",
    "urad bean": "black gram", "manioc": "cassava", "sunchoke": "jerusalem artichoke", "champedak": "cempedak",
    "chempedak": "cempedak", "calamondin": "calamansi", "shaddock": "pomelo", "tree tomato": "tamarillo",
    "cactus pear": "prickly pear", "balsam pear": "bitter gourd", "bitter melon": "bitter gourd", "wax gourd": "ash gourd",
    "winter melon": "ash gourd", "luffa": "sponge gourd", "hyacinth bean": "lablab", "carom": "ajwain",
    "reetha": "soapnut", "soapberry": "soapnut", "psyllium/isabgol": "psyllium", "broad bean": "fava bean",
    "butter bean": "lima bean", "acerola": "barbados cherry", "pitanga": "surinam cherry", "subabul": "leucaena",
    "subabul/leucaena": "leucaena", "ricebean": "rice bean", "areca nut/betel nut": "arecanut", "cacao/cocoa": "cocoa",
    "flaxseed/linseed": "linseed", "linseed/flax": "linseed", "flax": "linseed", "natural rubber": "rubber",
    "fibre hemp": "industrial hemp", "seed hemp": "industrial hemp", "hemp": "industrial hemp", "insecticidal neem": "neem",
    "pyrethrum daisy": "pyrethrum", "cycads": "cycad", "sorghum syrup varieties": "sweet sorghum",
    "tapping maples": "sugar maple", "agave (beverage varieties)": "agave", "napier grass": "napier grass",
    "elephant grass": "napier grass", "eggplant/aubergine": "brinjal", "sapodilla/chikoo": "sapodilla",
    "kudzu root": "kudzu", "arjun": "arjuna", "pandanus fruit": "pandan fruit", "lisianthus/eustoma": "lisianthus",
    "statice/limonium": "statice", "plumeria/frangipani": "plumeria", "money plant/pothos": "money plant",
    "hazelnut/filbert": "hazelnut", "indian rosewood/shisham": "shisham", "mexican yam bean": "jicama",
    "sweet lime/mosambi": "mosambi", "starfruit/carambola": "starfruit", "dragon fruit/pitaya": "dragon fruit",
    "indian jujube/ber": "ber", "canistel/eggfruit": "canistel", "pineapple guava/feijoa": "feijoa",
    "salak/snake fruit": "salak", "kaffir/makrut lime": "makrut lime", "haskap/honeyberry": "haskap",
    "aronia/chokeberry": "aronia", "chokeberry": "aronia", "pak choi/bok choy": "pak choi", "arugula/rocket": "arugula",
    "corn salad/mache": "corn salad", "zucchini/courgette": "zucchini", "horned melon/kiwano": "kiwano",
    "alfalfa/lucerne": "alfalfa", "hibiscus/roselle": "roselle", "lemon balm/melissa": "lemon balm",
    "sea asparagus/salicornia": "samphire", "sea asparagus": "samphire", "sea grapes/caulerpa": "sea grapes",
    "sea lettuce/ulva": "sea lettuce", "gum arabic/acacia": "gum arabic", "abaca/manila hemp": "abaca",
    "giloy/guduchi": "giloy", "pongamia/karanja": "pongamia", "black-eyed pea": "cowpea", "yellow lentil": "lentil",
    "desi chickpea": "chickpea", "kabuli chickpea": "chickpea", "eddoe": "taro", "fonio": "african fonio", "acha": "african fonio",
    "sweet pepper": "bell pepper", "round gourd": "tinda",
}

# Indian names & common English names (searchable aliases)
INDIAN = {
    "rice": "paddy, dhan, chawal, akki", "wheat": "gehun, godhi", "maize": "makka, corn, bhutta", "ragi": "nachni, mandua",
    "jowar": "jola, cholam", "pearl millet": "bajra, sajje, kambu", "tomato": "tamatar", "onion": "pyaz, eerulli, kanda",
    "potato": "aloo, batata", "green_chilli": "hari mirch, menasinakayi", "dry_chilli": "lal mirch, red chilli",
    "cabbage": "patta gobhi, kosu", "turmeric": "haldi, arishina", "pepper": "kali mirch, menasu", "cotton": "kapas, hatti",
    "sugarcane": "ganna, kabbu", "arecanut": "supari, adike, betel nut", "coconut": "nariyal, tenginakayi",
    "groundnut": "moongphali, shenga, peanut", "tur": "arhar, toor dal, togari", "moong": "green gram, hesaru",
    "banana": "kela, bale", "mango": "aam, mavu", "black gram": "urad, uddu", "chickpea": "chana, kadale, bengal gram",
    "lentil": "masoor", "kidney bean": "rajma", "horse gram": "kulthi, hurali", "moth bean": "matki", "cowpea": "lobia, alasande",
    "brinjal": "eggplant, aubergine, baingan, badane", "okra": "bhindi, lady's finger, bende", "bitter gourd": "karela, hagalakayi",
    "bottle gourd": "lauki, ghiya, sorekayi", "ridge gourd": "turai, heerekayi", "pointed gourd": "parwal",
    "ash gourd": "petha, boodu kumbalakayi", "snake gourd": "chichinda, padavalakayi", "tinda": "round gourd",
    "taro": "arbi, colocasia", "sweet potato": "shakarkandi, genasu", "elephant foot yam": "suran, jimikand",
    "fenugreek": "methi", "spinach": "palak", "coriander": "dhaniya, kothambari", "cumin": "jeera", "ginger": "adrak, shunti",
    "garlic": "lahsun, bellulli", "mustard": "sarson, rai", "sesame": "til, ellu", "linseed": "alsi, flax",
    "guava": "amrood, seebe", "papaya": "papita, parangi", "pomegranate": "anar, dalimbe", "sapodilla": "chikoo, sapota",
    "jamun": "jambul, nerale", "ber": "jujube, bore", "amla": "indian gooseberry, nellikayi", "tamarind": "imli, hunase",
    "jackfruit": "kathal, halasu", "mandarin": "santra, orange", "mosambi": "sweet lime", "lemon": "nimbu, nimbe",
    "marigold": "genda, chendu hoovu", "jasmine": "mogra, chameli, mallige", "tuberose": "rajnigandha, sugandharaja",
    "rose": "gulab", "chrysanthemum": "sevanti, guldaudi", "cardamom": "elaichi, yelakki", "bell pepper": "capsicum, shimla mirch", "lychee": "litchi",
    "sweet pepper": "capsicum", "clove": "laung",
    "cinnamon": "dalchini", "pearl millet ": "bajra", "foxtail millet": "kangni, navane", "little millet": "kutki, same",
    "kodo millet": "kodo, harka", "barnyard millet": "sanwa, oodalu", "proso millet": "chena, baragu", "sorghum": "jowar",
    "castor": "arandi, haralu", "safflower": "kusum", "niger seed": "ramtil, huchellu", "sunflower": "surajmukhi",
    "drumstick leaves": "moringa leaves", "moringa": "drumstick, sahjan, nugge", "curry leaf": "kadi patta, karibevu",
    "betel leaf": "paan", "tea": "chai", "jute": "pat, san", "neem": "bevu", "sandalwood": "chandan, srigandha",
    "teak": "sagwan, tega", "bamboo": "bans, bidiru", "cashew": "kaju, godambi", "watermelon": "tarbooz, kallangadi",
    "muskmelon": "kharbuja", "cucumber": "kheera, southekayi", "pumpkin": "kaddu, kumbalakayi", "carrot": "gajar",
    "radish": "mooli, mullangi", "beetroot": "chukandar", "cauliflower": "phool gobhi, hookosu", "peas": "matar",
    "garden pea": "matar, batani", "french bean": "beans, huruli kayi", "cluster bean": "gawar, guar",
    "ajwain": "carom, omum", "black cumin": "kala jeera", "nigella": "kalonji", "saffron": "kesar", "vanilla": "vanilla",
}

# Crops traded widely in Indian mandis: shown first, in this order
INDIA_COMMON = """rice wheat maize ragi jowar pearl_millet barley foxtail_millet little_millet kodo_millet barnyard_millet proso_millet
tur moong black_gram chickpea lentil kidney_bean horse_gram cowpea field_pea garden_pea french_bean cluster_bean moth_bean soybean
groundnut mustard sesame sunflower castor safflower niger_seed linseed cottonseed
tomato onion potato green_chilli brinjal okra cabbage cauliflower carrot radish beetroot garlic ginger bitter_gourd bottle_gourd
ridge_gourd snake_gourd ash_gourd pointed_gourd tinda cucumber pumpkin sweet_potato taro elephant_foot_yam cassava drumstick_leaves
spinach fenugreek coriander amaranth_greens bell_pepper spring_onion
banana mango papaya guava pomegranate sapodilla jamun ber amla jackfruit pineapple grape watermelon muskmelon lemon lime mandarin
mosambi sweet_orange apple coconut tamarind custard_apple lychee fig strawberry dragon_fruit
dry_chilli turmeric pepper cardamom clove cinnamon cumin fennel ajwain nutmeg vanilla curry_leaf
cotton jute sugarcane arecanut coffee tea rubber cashew cocoa
marigold jasmine rose chrysanthemum tuberose gerbera carnation gladiolus crossandra
oyster_mushroom button_mushroom milky_mushroom napier_grass berseem alfalfa
neem moringa aloe_vera ashwagandha tulsi giloy shatavari stevia lemongrass citronella mint
teak bamboo sandalwood eucalyptus casuarina melia_dubia silver_oak""".split()

BLOCKED = {"cannabis varieties only where legally authorised": "cannabis", "coca only where legally authorised": "coca",
           "opium poppy only where specifically licensed": "opium poppy"}
PERMIT = {"tobacco", "burley tobacco", "cigar tobacco", "flue-cured tobacco", "shade tobacco", "industrial hemp",
          "red sandalwood", "sandalwood", "agarwood", "aquilaria", "rosewood"}
TOXIC = {"foxglove", "pokeweed", "castor", "jatropha", "derris", "comfrey", "arnica", "periwinkle", "oleander",
         "cassava leaves", "taro leaves", "sweet flag", "tansy", "wormwood", "sweet wormwood"}
INVASIVE = {"water hyacinth", "lantana", "prosopis", "mesquite", "giant salvinia", "salvinia", "water lettuce", "kudzu", "giant reed"}
# group names, processed products and broken PDF fragments: not individual crops
EXCLUDE = {"fodder trees", "nitrogen-fixing trees", "fruiting agroforestry trees", "conifers", "ferns", "succulents",
           "groundcovers", "aquatic ornamentals", "topiary plants", "chrysanthemum relatives", "mangrove-associated edible plants",
           "freshwater algae", "microalgae", "algae", "lac host trees", "lac dye host systems", "cochineal cactus host plants",
           "gellan-producing crops (microbial fermentation feedstocks)", "latex-bearing euphorbia", "nicotine-bearing plants",
           "rotenone-bearing plants", "specialist use)", "turf grasses", "ornamental grasses", "triphala species", "za'atar herbs",
           "specialty baby leaf mixes", "specialty salad leaves", "edible flowers", "walnut (sap)", "birch (sap)",
           "brackish-water seaweed", "agar seaweeds", "alginate seaweeds", "carrageenan seaweeds", "rosin", "turpentine", "agar",
           "carrageenan", "cocoa butter", "corn germ", "medicinal/aromatic hemp varieties where licensed", "bonsai stock",
           "tobacco relatives used as research crops. cultivation,", "possession and trade of regulated species vary substantially by",
           "country and may require licences"}

PLANT_WORDS = re.compile(r"species|genus|plant|fruit|vegetable|cultivar|tree|grass|crop|herb|legume|bean|cereal|grain|spice|"
                         r"nut\b|palm|shrub|alga|seaweed|mushroom|fung|flower|root|tuber|berry|citrus|millet|wheat|rice|"
                         r"lettuce|cabbage|melon|squash|gourd|pepper|onion|fern|orchid|lily|daisy|food|edible|fibre|fiber|"
                         r"resin|gum|tea|coffee|hybrid|cactus|vine|bamboo|kelp|yam|pulse|forage|timber|weed|seed", re.I)
BAD_WORDS = re.compile(r"refer to|disambiguation|film|album|song|band\b|company|village|city|town|river|district|surname|"
                       r"given name|character|television|software|football|journal|magazine|novel|brand|game|ship|station", re.I)


def norm(s: str) -> str:
    s = s.lower().replace("’", "'").strip()
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"\s*\((seed crop|grain legume, cross-listed|dual-purpose|properly processed|managed use)\)", "", s)
    return {"pokeweed (toxic": "pokeweed"}.get(s, s)


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")


def title(s: str) -> str:
    keep_lower = {"of", "and", "or", "de"}
    return " ".join(w if w in keep_lower and i else (w[:1].upper() + w[1:]) for i, w in enumerate(s.split(" ")))


def build(raw):
    crops = {}   # canonical -> record
    for cat, name in raw["rows"]:
        sec = int(cat.split(".")[0])
        n = norm(name)
        if n in EXCLUDE or sec == 27:          # nursery products are a listing type, not crops
            continue
        blocked = BLOCKED.get(n)
        n = blocked or n
        alias = None
        if n in SYNONYMS:
            alias, n = n, SYNONYMS[n]
        elif "/" in n:
            n, alias = n.split("/", 1)[0].strip(), n
        cid = EXISTING.get(n) or slug(n)
        rec = crops.get(cid)
        if not rec:
            category, unit, units, hint = SECTIONS[sec]
            rec = crops[cid] = {"id": cid, "name": n, "category": category, "default_unit": unit, "units": list(units),
                                "sections": [], "aliases": set(), "hint": hint, "flags": set(), "blocked": bool(blocked)}
        if sec not in rec["sections"]:
            rec["sections"].append(sec)
        if alias:
            rec["aliases"].update(a.strip() for a in alias.split("/") if a.strip() != n)
    for rec in crops.values():
        n = rec["name"]
        if n in PERMIT or rec["id"] in PERMIT: rec["flags"].add("permit")
        if n in TOXIC: rec["flags"].add("toxic")
        if n in INVASIVE: rec["flags"].add("invasive")
        extra = INDIAN.get(rec["id"]) or INDIAN.get(n)
        if extra:
            rec["aliases"].update(a.strip() for a in extra.split(","))
        rec["aliases"].discard(n)
        rec["india_rank"] = INDIA_COMMON.index(rec["id"]) + 1 if rec["id"] in INDIA_COMMON else None
        rec["display"] = title(n)
    return crops


# ---------------- photos (Wikipedia / Wikimedia Commons) ----------------
# Polite use of the MediaWiki Action API: 50 titles per request, one request at a time.
API = "https://en.wikipedia.org/w/api.php"
BASE = {"action": "query", "format": "json", "formatversion": "2", "redirects": "1",
        "prop": "pageimages|description|pageprops", "piprop": "thumbnail|name", "pithumbsize": "400", "ppprop": "disambiguation"}


def wiki_title(s):
    return s[:1].upper() + s[1:]


def usable(page):
    """A page is usable if it is about a plant/crop and has a freely licensed (Commons) image."""
    if not page or page.get("missing") or "disambiguation" in (page.get("pageprops") or {}):
        return False
    src = (page.get("thumbnail") or {}).get("source", "")
    desc = page.get("description") or ""
    return "/commons/" in src and bool(PLANT_WORDS.search(desc)) and not BAD_WORDS.search(desc)


def photo_of(page, confidence):
    src = page["thumbnail"]["source"].split("?")[0]
    m = re.search(r"/commons/thumb/[0-9a-f]/[0-9a-f]{2}/([^/]+)/", src) or re.search(r"/commons/[0-9a-f]/[0-9a-f]{2}/([^/]+)$", src)
    return {"image_url": src, "image_page": f"https://commons.wikimedia.org/wiki/File:{m.group(1)}" if m else None,
            "wiki_title": page["title"], "confidence": confidence}


def lookup_titles(client, titles):
    """{requested title: page} following normalisation and redirects."""
    out = {}
    for i in range(0, len(titles), 50):
        chunk = titles[i:i + 50]
        r = client.get(API, params={**BASE, "titles": "|".join(chunk)})
        r.raise_for_status()
        q = r.json().get("query", {})
        alias = {n["from"]: n["to"] for n in q.get("normalized", [])}
        redir = {n["from"]: n["to"] for n in q.get("redirects", [])}
        pages = {p["title"]: p for p in q.get("pages", [])}
        for t in chunk:
            t2 = alias.get(t, t)
            out[t] = pages.get(redir.get(t2, t2))
        time.sleep(0.5)
    return out


def find_photos(client, recs):
    res = {}
    # 1) exact names and aliases
    cands = {r["id"]: [wiki_title(r["name"])] + [wiki_title(a) for a in sorted(r["aliases"]) if a.isascii()][:3] for r in recs}
    found = lookup_titles(client, sorted({t for ts in cands.values() for t in ts}))
    for r in recs:
        page = next((found.get(t) for t in cands[r["id"]] if usable(found.get(t))), None)
        if page:
            res[r["id"]] = photo_of(page, "high")
    # 2) clarified titles, e.g. "Date (fruit)"
    left = [r for r in recs if r["id"] not in res]
    hints = ["plant", "fruit", "vegetable", "flower", "tree", "spice", "mushroom", "crop", "grass", "herb", "seaweed", "genus"]
    cands = {r["id"]: [f"{wiki_title(r['name'])} ({h})" for h in hints] for r in left}
    found = lookup_titles(client, sorted({t for ts in cands.values() for t in ts}))
    for r in left:
        page = next((found.get(t) for t in cands[r["id"]] if usable(found.get(t))), None)
        if page:
            res[r["id"]] = photo_of(page, "medium")
    # 3) full-text search, one crop at a time
    for r in [r for r in recs if r["id"] not in res]:
        resp = client.get(API, params={**{k: v for k, v in BASE.items() if k != "redirects"}, "generator": "search",
                                       "gsrsearch": f'{r["name"]} {r["hint"]}', "gsrlimit": "4"})
        pages = sorted(resp.json().get("query", {}).get("pages", []), key=lambda p: p.get("index", 99))
        page = next((p for p in pages if usable(p)), None)
        res[r["id"]] = photo_of(page, "low") if page else {"image_url": None, "image_page": None, "wiki_title": None, "confidence": "none"}
        time.sleep(1.0)
    return res


# exact Wikipedia pages for crops the automatic match got wrong or only roughly right
PHOTO_OVERRIDES = {
    "muskmelon": "Cucumis melo", "milky_mushroom": "Calocybe indica", "moringa": "Moringa oleifera",
    "rubber_plant": "Ficus elastica", "tea_tree": "Melaleuca alternifolia", "garden_egg": "Solanum aethiopicum",
    "meranti": "Shorea", "sugar_palm": "Arenga pinnata", "hog_plum": "Spondias mombin", "velvet_bean": "Mucuna pruriens",
    "illipe_nut": "Shorea stenoptera", "summer_squash": "Cucurbita pepo", "plum_tomato": "Plum tomato",
    "beefsteak_tomato": "Beefsteak tomato", "bhringraj": "Eclipta prostrata", "brahmi": "Bacopa monnieri",
    "gudmar": "Gymnema sylvestre", "kapur": "Dryobalanops aromatica", "oakleaf_lettuce": "Lettuce",
    "cigar_tobacco": "Tobacco", "mustard_spinach": "Komatsuna", "drumstick_leaves": "Moringa oleifera",
    "amaranth_greens": "Amaranthus tricolor", "marigold": "Tagetes erecta", "castor": "Castor bean",
    "cocoa": "Theobroma cacao", "berseem": "Trifolium alexandrinum", "coffee": "Coffea arabica",
    "field_pea": "Pea", "velvet_tamarind": "Dialium guineense", "star_grass": "Cynodon plectostachyus",
    "waxflower": "Chamelaucium uncinatum",
}
# matches that landed on a general topic page instead of the crop itself are not "exact" -> placeholder
GENERIC_PAGES = {"Fodder", "Forage", "Legume", "Leaf vegetable", "Microgreen", "Salad", "Tropical fruit", "Nut (fruit)",
                 "Mushroom hunting", "Kyoyasai", "Menara (tree)", "Palm sugar", "Vegetable", "Fruit", "Herb", "Spice",
                 "Flower", "Seed", "Cereal", "Grain", "Berry", "Mushroom", "Seaweed", "Edible mushroom", "Root vegetable",
                 "Sprouting", "Leaf", "Food", "Crop", "Plant", "Tree", "Grass", "Medicinal plants", "Essential oil"}


def apply_overrides(client, cache, crops):
    for cid, v in cache.items():
        rec = crops.get(cid)
        if v.get("confidence") == "low" and (v.get("wiki_title") in GENERIC_PAGES or (rec and rec["category"] == "microgreen")):
            cache[cid] = {"image_url": None, "image_page": None, "wiki_title": None, "confidence": "none"}
    wanted = {cid: t for cid, t in PHOTO_OVERRIDES.items() if cid in crops}
    found = lookup_titles(client, sorted(set(wanted.values())))
    for cid, t in wanted.items():
        page = found.get(t)
        if page and (page.get("thumbnail") or {}).get("source", "").find("/commons/") > 0:
            cache[cid] = photo_of(page, "high")
        else:
            print("override not usable:", cid, t)


def sql_str(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, (list, set)):
        return "array[" + ",".join(sql_str(x) for x in sorted(v) if x) + "]::text[]" if v else "'{}'::text[]"
    return "'" + str(v).replace("'", "''") + "'"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-images", action="store_true")
    args = ap.parse_args()
    raw = json.loads((DATA / "catalogue_raw.json").read_text(encoding="utf-8"))
    crops = build(raw)
    cache_file = DATA / "crop_images.json"
    cache = json.loads(cache_file.read_text(encoding="utf-8")) if cache_file.exists() else {}
    if not args.no_images:
        todo = [r for r in crops.values() if r["id"] not in cache and not r["blocked"]]
        with httpx.Client(headers={**UA, "Api-User-Agent": UA["User-Agent"]}, timeout=60, follow_redirects=True) as client:
            cache.update(find_photos(client, todo))
            apply_overrides(client, cache, crops)
        cache_file.write_text(json.dumps(cache, indent=1, ensure_ascii=False, sort_keys=True), encoding="utf-8")

    out = []
    for rec in sorted(crops.values(), key=lambda r: (r["india_rank"] or 9999, r["display"])):
        img = cache.get(rec["id"], {})
        out.append({**{k: rec[k] for k in ("id", "display", "category", "default_unit", "units", "sections", "india_rank", "blocked")},
                    "aliases": sorted(rec["aliases"]), "flags": sorted(rec["flags"]),
                    "image_url": img.get("image_url"), "image_page": img.get("image_page"),
                    "image_confidence": img.get("confidence", "none")})
    (DATA / "crops.json").write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")

    lines = ["-- GENERATED by scripts/build_crop_catalogue.py - do not edit by hand.",
             "-- Crop catalogue (World Agricultural Master Catalogue, cleaned) with photos from Wikimedia Commons.",
             "insert into public.crops (id, name_en, category, default_unit, units, aliases, flags, blocked, india_rank,",
             "                          catalogue_sections, image_url, image_page, image_confidence) values"]
    vals = []
    for r in out:
        vals.append("  (" + ", ".join(sql_str(x) for x in (
            r["id"], r["display"], r["category"], r["default_unit"], r["units"], r["aliases"], r["flags"], r["blocked"],
            r["india_rank"], [str(s) for s in r["sections"]], r["image_url"], r["image_page"], r["image_confidence"])) + ")")
    lines.append(",\n".join(vals))
    lines.append("""on conflict (id) do update set
  category = excluded.category, units = excluded.units, aliases = excluded.aliases, flags = excluded.flags,
  blocked = excluded.blocked, india_rank = excluded.india_rank, catalogue_sections = excluded.catalogue_sections,
  image_url = excluded.image_url, image_page = excluded.image_page, image_confidence = excluded.image_confidence,
  -- never rename an existing crop or change its default unit (keeps the original 25 as they were)
  name_en = public.crops.name_en,
  default_unit = public.crops.default_unit;""")
    MIGRATION.write_text("\n".join(lines) + "\n", encoding="utf-8")

    conf = {c: sum(1 for r in out if r["image_confidence"] == c) for c in ("high", "medium", "none")}
    print(f"crops: {len(out)} | blocked: {sum(r['blocked'] for r in out)} | india-common: {sum(1 for r in out if r['india_rank'])}"
          f" | flags: permit {sum('permit' in r['flags'] for r in out)}, toxic {sum('toxic' in r['flags'] for r in out)},"
          f" invasive {sum('invasive' in r['flags'] for r in out)}")
    print("photos:", conf)
    unknown = [c for c in INDIA_COMMON if c not in crops]
    print("india-common ids not in catalogue:", unknown)


if __name__ == "__main__":
    main()
