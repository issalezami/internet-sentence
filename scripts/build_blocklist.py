"""Builds worker/blocklist.ts from the LDNOOBW lists (CC BY 4.0) + scripts/blocklist/extra.json.

Why the frequency check: the sentence is multilingual, so a banned word in one language can be an
everyday word in another (Turkish 'am' is English 'am', Swedish 'hora' is Spanish 'hour'). Any entry
that is common in another language is dropped here, unless it is listed in KEEP.

  pip install wordfreq
  python3 scripts/build_blocklist.py          # writes worker/blocklist.ts and prints what it dropped
"""
import json, glob, os, re, unicodedata
from wordfreq import zipf_frequency as _zipf

def zipf_frequency(word, lang):
    # Japanese, Korean and Chinese need extra tokenizers (MeCab, jieba); without them, skip those lookups.
    try: return _zipf(word, lang)
    except Exception: return 0.0

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, '..', 'worker', 'blocklist.ts')
LANGS = ['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'tr', 'id', 'ms', 'pl', 'sv', 'ru', 'uk', 'ar', 'fa', 'hi', 'ur', 'bn', 'vi', 'fil', 'ja', 'ko', 'zh']
OTHER_MAX = 3.3       # zipf ≥ 3.3 ≈ more than 2 per million words: an everyday word somewhere
CJK = re.compile(r'[぀-ヿ㐀-鿿가-힯฀-๿]')

# Entries reviewed by hand: offensive even though common elsewhere, or common but clearly a slur.
KEEP = {'قحبه', 'قحبة', 'خره', 'خول', 'كير', 'کیر', 'bullshit', 'dildo', 'milf', 'blowjob', 'asshole', 'fucker', 'fucking', 'fucked', 'fuckin', 'bastardo', 'culo', 'paki', 'rapist', 'boobs', 'hentai', 'retard', 'kkk', 'wtf', 'mf', 'merde', 'coño', 'verga', 'fitta', 'göt', 'piç', 'siktir', 'orospu', 'sik', 'кurwa', 'jebany', 'kurwy', 'pizda', 'chuj', 'puto', 'pédé', 'pendejo', 'puttana', 'vaffanculo', 'troia', 'stronzo', 'stronza', 'coglione', 'minchia', 'caralho', 'porra', 'foda', 'foder', 'salope', 'connard', 'pute', 'hurensohn', 'schlampe', 'arschloch', 'ficken', 'hoer', 'neuken', 'kut', 'lul', 'pik', 'slet', 'godverdomme', 'knulla', 'kuk', 'fisse', 'kantot', 'burat', 'bayag', 'bangsat', 'bajingan', 'taik', 'lund', 'loda', 'lodu', 'kuma', 'lồn', 'cặc', 'buồi', 'dupa', 'kurva', 'jebat', 'pizda', 'ass', 'tits', 'shitty', 'kacke', 'хуя', 'хуйня', 'блять', 'бля', 'нахуй', 'похуй', 'мудак', 'пизда', 'пиздец', 'жопа', 'говно', 'хер', 'ебать', 'сучка', 'суки', 'чмо', 'порно', 'дерьмо', 'хрен', 'جنده', 'پورن', 'fuck', 'shit', 'bitch', 'porn', 'sex', 'cunt', 'whore', 'pussy', 'dick', 'nigger', 'faggot', 'puta', 'merda', 'mierda', 'cazzo', 'putain', 'scheiße', 'kurwa', 'хуй', 'сука', 'блядь', 'كس', 'زب', 'نيك', 'سكس', 'секс', 'porno', 'xxx', 'rape', 'bastard', 'slut', 'cock'}
# LDNOOBW entries that are ordinary words (checked against their own meaning, not just frequency).
DROP = {'asno', 'aborto', 'amador', 'aranha', 'asesinato', 'bobo', 'byk', 'fan', 'am', 'sm', 'xx', '3p', '13.', 'anus', 'arsch', 'ânus', 'penis', 'vagina', 'nude', 'naked', 'blonde', 'bunny', 'cheese', 'kinky', 'ball', 'balls', 'tit', 'mama', 'baba', 'dama', 'coca', 'hora', 'babe', 'bra', 'beaver', 'snatch', 'pole', 'oral', 'erotic', 'escort', 'gay', 'lesbian', 'homo', 'queer', 'jew', 'muslim', 'arab', 'black', 'yaoi', 'pot', 'cadavere', 'spagnola', 'pesce', 'regina', 'tirare', 'battere', 'cerveja', 'inferno', 'infierno', 'satan', 'helvete', 'helvetet', 'schatje', 'beurt', 'paal', 'balen', 'pompa', 'pipi', 'pipì', 'domination', 'playboy', 'trio', 'drogas', 'racista', 'idiota', 'imbécil', 'maldito', 'sexual', 'sexually', 'homosexual', 'heterosexual', 'lésbica', 'travesti', 'cocaína', 'burro', 'folle', 'bimbo', 'monta', 'olla', 'saco', 'comer', 'chupar', 'gozar', 'concha', 'esperma', 'semen', 'nackt', 'naakt', 'topless', 'nipples', 'panty', 'butt', 'sucks', 'suck', 'lolita', 'guro', 'mufti', 'tusan', 'maal', 'suar', 'chut', 'fica', 'sega', 'pedo', 'porca', 'porco', 'debil', 'mong', 'tanga', 'pinto', 'pau', 'cesso', 'battere', 'scopare', 'cazzata', 'tette', 'palle', 'gueule', 'cul', 'chier', 'foutre', 'baiser', 'chatte', 'couilles', 'reet', 'kont', 'muschi', 'titten', 'pissen', 'poppen', 'vibrator', 'viagra', 'incest', 'bondage', 'bdsm', 'bbw', 'orgasm', 'masturbation', 'anale', 'transar', 'vadia', 'skita', 'pelacur', 'pantat', 'prostituta', 'corno', 'brutta', 'paska', 'perse', 'molo', 'panna', 'kusi', 'kusta', 'pök', 'tomba', 'mavi', 'malaya', 'puki', 'tite', 'coli', 'anjir', 'aq', 'suka', 'sucka', 'horny', 'sexy', 'sexo', 'hardcore', 'hard core', 'neonazi', 'nazi', 'hitler', 'cum', 'pisser', 'nutten', 'luder', 'dritt', 'gerber', 'péter', 'bitte', 'nicht', 'hol', 'fing', 'del', 'bite', 'caca', 'cagar', 'cagare', 'pis', 'gol', 'на', 'хохол', 'сиськи', 'شهوت', 'هرزه', 'برهنه', 'لخت', 'سوپر', 'حشر', 'اغتصاب', 'جماع', 'شاذ', 'زبر', 'فرج', 'عرصه', 'منی', 'تجاوز', 'کون', 'کونی', 'tai', 'du', 'cứt'}

def light(s):
    s = unicodedata.normalize('NFKC', s).lower()
    s = re.sub('[ً-ٰٟـ]', '', s)
    for a, b in (('أ', 'ا'), ('إ', 'ا'), ('آ', 'ا'), ('ٱ', 'ا'), ('ة', 'ه'), ('ى', 'ي'), ('ؤ', 'و'), ('ئ', 'ي'), ('ک', 'ك'), ('ی', 'ي'), ('ہ', 'ه'), ('ھ', 'ه'), ('ё', 'е')):
        s = s.replace(a, b)
    return re.sub(r"[\s._\-*'\"`~^|+=,:;/\\()\[\]{}<>​-‏]+", '', s)

def fold(s):
    d = unicodedata.normalize('NFD', light(s))
    return unicodedata.normalize('NFC', re.sub(r'(?<=[a-z])[̀-ͯ]+', '', d))

entries = {}   # word -> source language
for f in sorted(glob.glob(os.path.join(HERE, 'blocklist', 'ldnoobw', '*.json'))):
    lang = os.path.basename(f)[:-5]
    for w in json.load(open(f, encoding='utf8')):
        w = w.strip()
        if not w or len(w.split()) > 3: continue
        entries.setdefault(('ld', w), lang)
extra = json.load(open(os.path.join(HERE, 'blocklist', 'extra.json'), encoding='utf8'))
for lang, ws in extra.items():
    if lang.startswith('_'): continue
    for w in ws: entries.setdefault(('ex', w.strip()), lang)

kept, dropped = {}, []
for (src, w), lang in entries.items():
    joined = w.replace(' ', '')
    n = light(joined)
    if not n: continue
    if src == 'ld' and (w.lower() in DROP or (len(n) <= 2 and not CJK.search(n))):
        dropped.append((w, lang, 'short/drop-list')); continue
    if n not in KEEP and fold(n) not in KEEP:
        # Words with accents only ever match as written, so check the written form; others match folded.
        probe = n if n != fold(n) else fold(n)
        own = zipf_frequency(probe, lang) if lang in LANGS else 0.0
        top, where = max((zipf_frequency(probe, L), L) for L in LANGS if L != lang)
        # Innocent elsewhere = clearly more common in another language than in its own
        # (a borrowed swear word like "bullshit" in German is about as common as at home, so it stays).
        if top >= OTHER_MAX and top >= own + 1.0:
            dropped.append((w, lang, f'common in {where} ({top:.1f} vs {own:.1f})')); continue
    kept[joined] = lang

# Substring roots: long, unambiguous stems that catch compounds like "fuckyou" or "كسمكم".
ROOTS = ['fuck', 'motherf', 'cocksuck', 'nigger', 'nigga', 'faggot', 'whore', 'bitch', 'porn', 'asshole', 'wanker', 'dildo',
         'kurwa', 'pierdol', 'jeban', 'skurwy', 'fotze', 'hurensohn', 'wichser', 'arschloch', 'scheiss', 'cazzo', 'vaffancul',
         'puttan', 'coglion', 'putain', 'encul', 'salope', 'connard', 'mierda', 'pendej', 'gilipoll', 'hijueput', 'hijodeput',
         'caralh', 'buceta', 'siktir', 'orospu', 'amına', 'yarrak', 'putangina', 'kontol', 'memek', 'ngentot', 'jancok',
         'pukimak', 'madarchod', 'behenchod', 'bhenchod', 'chutiya', 'bhosd',
         'شرموط', 'منيوك', 'قحب', 'معرص', 'كسمك', 'كسختك', 'انيكك', 'متناك', 'نيكني', 'كسكش', 'مادرجنده', 'جنده',
         'хуй', 'пизд', 'ебан', 'ебат', 'бляд', 'блят', 'пидор', 'пидар', 'долбоеб', 'уебок', 'уебан', 'заеб',
         'चोद', 'चूतिया', 'চোদ', 'চুদ', '씨발', '개새끼', '操你', '傻逼', '鸡巴', '他妈的', 'まんこ', 'ควย', 'เย็ด']

with open(OUT, 'w', encoding='utf8') as fh:
    fh.write('// Generated by scripts/build_blocklist.py — do not edit by hand.\n')
    fh.write('// Sources: LDNOOBW "List of Dirty, Naughty, Obscene and Otherwise Bad Words" (CC BY 4.0) + scripts/blocklist/extra.json.\n')
    fh.write('export const BLOCKED: string[] = ' + json.dumps(sorted(kept), ensure_ascii=False) + ';\n')
    fh.write('export const ROOTS: string[] = ' + json.dumps(ROOTS, ensure_ascii=False) + ';\n')

by = {}
for w, lang in kept.items(): by[lang] = by.get(lang, 0) + 1
print('kept', len(kept), 'dropped', len(dropped))
print(' '.join(f'{k}:{v}' for k, v in sorted(by.items())))
for w, lang, why in sorted(dropped, key=lambda x: x[2]): print('DROP', lang, w, '—', why)
