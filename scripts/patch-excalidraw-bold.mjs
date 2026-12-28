import { readdir, readFile, writeFile } from "node:fs/promises";

// Excalidraw 0.18 has no text weight. Keep this small, checked compatibility
// patch reproducible for both development and production (including exports).
export async function patchExcalidrawBold() {
  for (const mode of ["dev", "prod"]) {
    const directory = new URL(`../node_modules/@excalidraw/excalidraw/dist/${mode}/`, import.meta.url);
    let font = false, svg = false, panel = false, metrics = false, radiusPanel = false, radiusRenderer = false;
    let defaults = 0;
    for (const file of await readdir(directory)) {
      if (!file.endsWith(".js")) continue;
      const path = new URL(file, directory);
      const original = await readFile(path, "utf8");
      let source = original;
      if (mode === "dev") {
        source = source.replace('var getFontString = ({\n  fontSize,\n  fontFamily\n}) => {\n  return `${fontSize}px ${getFontFamilyString({ fontFamily })}`;', 'var getFontString = ({\n  fontSize,\n  fontFamily,\n  customData\n}) => {\n  return `${customData?.omsFontWeight === 700 ? "bold " : ""}${fontSize}px ${getFontFamilyString({ fontFamily })}`;');
      } else {
        source = source.replace(/\(\{fontSize:(\w+),fontFamily:(\w+)\}\)=>`\$\{\1\}px \$\{(\w+)\(\{fontFamily:\2\}\)\}`/, '({fontSize:$1,fontFamily:$2,customData:omsData})=>`${omsData?.omsFontWeight===700?"bold ":""}${$1}px ${$3({fontFamily:$2})}`');
      }
      if (!source.includes('"font-weight",')) {
        source = source.replace(/(\w+)\.setAttribute\("font-family",\s*(\w+)\((\w+)\)\)([;,])/, '$1.setAttribute("font-weight", $3.customData?.omsFontWeight === 700 ? "700" : "400")$4$1.setAttribute("font-family", $2($3))$4');
      }
      if (!source.includes('"omsToggleBold"')) {
        source = source.replace(/(\w+)\("changeFontSize"\),/, '$1("changeFontSize"), $1("omsToggleBold"),');
      }
      if (mode === "dev") {
        source = source.replace('const fontSize = parseFloat(font);', 'const fontSize = parseFloat(font.replace(/^bold /, ""));');
        if (!source.includes('customData: { omsFontWeight: 400')) {
          source = source.replace('        fontSize,\n        fontFamily,\n        text,', '        fontSize,\n        fontFamily,\n        customData: { omsFontWeight: 400, ...element.customData },\n        text,');
          source = source.replace('    originalText: opts.originalText ?? text,', '    customData: { omsFontWeight: 400, ...opts.customData },\n    originalText: opts.originalText ?? text,');
        }
      } else {
        source = source.replace(/(\w+)=parseFloat\((\w+)\),(\w+)=(\w+)\((\w+),\1,/, '$1=parseFloat($2.replace(/^bold /,"")),$3=$4($5,$1,');
        if (!source.includes('customData:{omsFontWeight:400')) {
          source = source.replace(/fontSize:(\w+),fontFamily:(\w+),text:(\w+),textAlign:(\w+)\.textAlign/, 'fontSize:$1,fontFamily:$2,customData:{omsFontWeight:400,...$4.customData},text:$3,textAlign:$4.textAlign');
          source = source.replace(/originalText:(\w+)\.originalText\?\?(\w+),autoResize:/, 'customData:{omsFontWeight:400,...$1.customData},originalText:$1.originalText??$2,autoResize:');
        }
      }
      if (!source.includes('"omsCornerRadius"')) {
        source = source.replace(/(\w+)\("changeRoundness"\)/, '[$1("changeRoundness"), $1("omsCornerRadius")]');
      }
      // An explicit radius uses pixels; clamp to half the edge to avoid overlap.
      if (!source.includes('/* oms-exact-radius */')) {
        source = source.replace(/(var getCornerRadius = \(x, element\) => \{)/, '$1\n  /* oms-exact-radius */ if (element.roundness?.value != null) return Math.max(0, Math.min(x / 2, element.roundness.value));');
        source = source.replace(/(\w+)=\((\w+),(\w+)\)=>\{if\(\3\.roundness\?\.type===(\w+)\.PROPORTIONAL_RADIUS/, '$1=($2,$3)=>{/* oms-exact-radius */if($3.roundness?.value!=null)return Math.max(0,Math.min($2/2,$3.roundness.value));if($3.roundness?.type===$4.PROPORTIONAL_RADIUS');
      }
      radiusPanel ||= source.includes('"omsCornerRadius"');
      radiusRenderer ||= source.includes("/* oms-exact-radius */");
      metrics ||= source.includes('.replace(/^bold /,');
      defaults += (source.match(/customData:\s*\{\s*omsFontWeight:\s*400/g) || []).length;
      font ||= source.includes('omsFontWeight') && source.includes('bold ');
      svg ||= source.includes('"font-weight",') && source.includes('omsFontWeight');
      panel ||= source.includes('"omsToggleBold"');
      if (source !== original) await writeFile(path, source);
    }
    if (!font || !svg || !panel || !metrics || defaults !== 2 || !radiusPanel || !radiusRenderer) throw new Error(`Excalidraw ${mode} bold patch no longer matches. Review the library upgrade before building.`);
  }
}
