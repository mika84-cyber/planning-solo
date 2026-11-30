// Compactage des fichiers du formulaire autonome : commentaires et espaces
// retirés, syntaxe simplifiée. Dans les modules (app.js et ce qu'il importe),
// les noms internes sont aussi raccourcis ; sheets.js et device.js, scripts
// classiques, gardent les leurs : ils définissent des variables globales lues
// par app.js. Le service worker est laissé tel quel.
// Partagé par `minify-standalone.mjs` (site principal) et `build-congecp.mjs`
// (site autonome Congé CP).
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { minifySync } from "rolldown/utils";
import { transform } from "lightningcss";

// Le service worker du formulaire garde son texte : ses empreintes de cache
// sont calculées ensuite. Le moteur PDF (jsPDF, déjà compacté) est repassé
// sans renommage : sa syntaxe simplifiée gagne encore 8 Kio compressés.
const SKIP = new Set(["sw.js"]);
const MODULE_SYNTAX = /^\s*(?:import|export)\s/m;

/** Compacte sheets.js sans perte : factorise les valeurs par défaut répétées
 *  sur les feuilles structurées et vérifie l'égalité profonde exacte avant
 *  écriture. */
function compactSheetsSource(source) {
  const original = new Function(`${source}; return SHEETS;`)();
  const hasFullField = (f) => "a" in f && "e" in f && "i" in f && "d" in f && "p" in f;
  const hasFullRow = (r) => "t" in r && "de" in r && "ar" in r && "s" in r && "m" in r;
  const packed = original.map((sheet) => {
    const { fields, rows, ...rest } = sheet;
    const fullFields = fields.every(hasFullField);
    const fullRows = Boolean(rows?.length) && rows.every(hasFullRow);
    const out = {
      ...rest,
      ...(fullFields ? { _f: 1 } : {}),
      f: fields.map((field) => {
        const copy = { ...field };
        if (copy.p && copy.p[0] === 255 && copy.p[1] === 255 && copy.p[2] === 255) copy.p = 1;
        else if (copy.p && copy.p[0] === 254 && copy.p[1] === 254 && copy.p[2] === 254) copy.p = 0;
        if (fullFields) {
          if (copy.a === "left") delete copy.a;
          if (copy.e === 0) delete copy.e;
          if (copy.i === 1) delete copy.i;
          if (copy.d === 1) delete copy.d;
          if (copy.p === 1) delete copy.p;
        }
        return copy;
      }),
    };
    if (rows) {
      if (fullRows) out._r = 1;
      out.r = rows.map((row) => {
        const copy = { ...row };
        if (fullRows) for (const key of ["t", "de", "ar", "s", "m"]) if (copy[key] === null) delete copy[key];
        return copy;
      });
    }
    return out;
  });
  const code = `var SHEETS=(${JSON.stringify(packed)}).map(function(s){var ff=s._f,fr=s._r;delete s._f;delete s._r;s.fields=s.f.map(function(f){var o=ff?Object.assign({a:"left",e:0,i:1,d:1,p:[255,255,255]},f):Object.assign({},f);if(f.p===1)o.p=[255,255,255];else if(f.p===0)o.p=[254,254,254];return o;});delete s.f;if(s.r){s.rows=s.r.map(function(r){return fr?Object.assign({t:null,de:null,ar:null,s:null,m:null},r):r;});delete s.r;}return s;});`;
  const restored = new Function(`${code} return SHEETS;`)();
  const canonical = (list) => JSON.stringify(list.map((s) => Object.fromEntries(Object.entries({
    ...s,
    fields: s.fields.map((f) => Object.fromEntries(Object.entries(f).sort())),
    ...(s.rows ? { rows: s.rows.map((r) => Object.fromEntries(Object.entries(r).sort())) } : {}),
  }).sort())));
  if (canonical(restored) !== canonical(original)) {
    throw new Error("sheets.js : la recompaction a altéré les données SHEETS");
  }
  return code;
}

/** Compacte sur place les scripts et styles du dossier donné. */
export async function compactStandalone(directory) {
  let before = 0;
  let after = 0;
  for (const name of await readdir(directory)) {
    if (SKIP.has(name)) continue;
    const path = join(directory, name);
    if (name.endsWith(".js")) {
      const source = await readFile(path, "utf8");
      const prepared = name === "sheets.js" ? compactSheetsSource(source) : source;
      const isModule = MODULE_SYNTAX.test(prepared);
      const result = minifySync(name, prepared, {
        module: isModule,
        compress: true,
        mangle: isModule ? { toplevel: true } : { toplevel: false },
      });
      if (result.errors?.length) throw new Error(`${name} : ${result.errors.map((error) => error.message).join(" ; ")}`);
      before += Buffer.byteLength(source);
      after += Buffer.byteLength(result.code);
      await writeFile(path, result.code);
    } else if (name.endsWith(".css")) {
      const source = await readFile(path);
      const { code } = transform({ filename: name, code: source, minify: true });
      before += source.length;
      after += code.length;
      await writeFile(path, code);
    }
  }
  return { before, after };
}
