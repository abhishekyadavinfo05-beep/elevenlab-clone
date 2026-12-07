const VOWELS: Record<string, string> = {
  अ: "a",
  आ: "aa",
  इ: "i",
  ई: "ee",
  उ: "u",
  ऊ: "oo",
  ऋ: "ri",
  ए: "e",
  ऐ: "ai",
  ओ: "o",
  औ: "au",
  अं: "am",
  अः: "aha",
};

const MATRAS: Record<string, string> = {
  "ा": "aa",
  "ि": "i",
  "ी": "ee",
  "ु": "u",
  "ू": "oo",
  "ृ": "ri",
  "े": "e",
  "ै": "ai",
  "ो": "o",
  "ौ": "au",
  "ं": "n",
  "ँ": "n",
  "ः": "h",
  "्": "",
  "़": "",
};

const CONSONANTS: Record<string, string> = {
  क: "k",
  ख: "kh",
  ग: "g",
  घ: "gh",
  ङ: "ng",
  च: "ch",
  छ: "chh",
  ज: "j",
  झ: "jh",
  ञ: "ny",
  ट: "t",
  ठ: "th",
  ड: "d",
  ढ: "dh",
  ण: "n",
  त: "t",
  थ: "th",
  द: "d",
  ध: "dh",
  न: "n",
  प: "p",
  फ: "ph",
  ब: "b",
  भ: "bh",
  म: "m",
  य: "y",
  र: "r",
  ल: "l",
  व: "v",
  श: "sh",
  ष: "sh",
  स: "s",
  ह: "h",
  क़: "q",
  ख़: "kh",
  ग़: "gh",
  ज़: "z",
  ड़: "r",
  ढ़: "rh",
  फ़: "f",
};

const DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
  "।": ".",
  "॥": ".",
};

export function hasDevanagari(input: string): boolean {
  return /[\u0900-\u097F]/.test(input);
}

export function transliterateDevanagariToPhonetic(input: string): string {
  if (!hasDevanagari(input)) return input;
  let out = "";
  const chars = Array.from(input);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] || "";

    if (DIGITS[ch] !== undefined) {
      out += DIGITS[ch];
      continue;
    }

    if (VOWELS[ch] !== undefined) {
      out += VOWELS[ch];
      continue;
    }

    if (MATRAS[ch] !== undefined) {
      out += MATRAS[ch];
      continue;
    }

    if (CONSONANTS[ch] !== undefined) {
      const base = CONSONANTS[ch];
      if (next === "्") {
        // Halant suppresses inherent schwa
        out += base;
        i += 1;
      } else if (MATRAS[next] !== undefined) {
        out += base + MATRAS[next];
        i += 1;
      } else {
        // Inherent 'a' unless at end of word
        const isWordEnd = !next || /[\s.,!?;:।॥"'\-]/.test(next);
        out += isWordEnd ? base : `${base}a`;
      }
      continue;
    }

    out += ch;
  }

  return out.replace(/\s+/g, " ").trim();
}

export function prepareScriptForNeuralTTS(rawText: string): string {
  let text = rawText.trim();
  // Convert Studio vocal cues into natural spoken phrasing/pauses
  text = text
    .replace(/<breath>/gi, ", ... ")
    .replace(/<gasp>/gi, ", oh! ")
    .replace(/<laugh>/gi, ", ha ha! ")
    .replace(/\|yeah\|/gi, "yeah,")
    .replace(/\|mhm\|/gi, "mm-hmm,");

  if (hasDevanagari(text)) {
    text = transliterateDevanagariToPhonetic(text);
  }

  return text.replace(/\s+/g, " ").trim();
}
