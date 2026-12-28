import { readdir, readFile, writeFile } from 'node:fs/promises';

// Keep links in the native scene so zoom, rotation, editing and exports agree.
// Checked against the pinned Excalidraw build, alongside our typography patch.
export async function patchExcalidrawLinks() {
  for (const mode of ['dev', 'prod']) {
    const directory = new URL(`../node_modules/@excalidraw/excalidraw/dist/${mode}/`, import.meta.url);
    const found = new Set();
    for (const file of await readdir(directory)) {
      if (!file.endsWith('.js')) continue;
      const path = new URL(file, directory), original = await readFile(path, 'utf8');
      let source = original;
      if (!source.includes('/* oms-link-underline */')) {
        const pattern = mode === 'dev'
          ? /context\.fillText\(\s*lines\[index\],\s*horizontalOffset,\s*index \* lineHeightPx \+ verticalOffset\s*\);/
          : /(\w+)\.fillText\((\w+)\[(\w+)\],(\w+),\3\*(\w+)\+(\w+)\)/;
        source = source.replace(pattern, (...match) => {
          if (mode === 'dev') return '/* oms-link-underline */ omsUnderlineCanvasLink(context, element, lines[index], horizontalOffset, index * lineHeightPx + verticalOffset);' + match[0];
          const prefix = source.slice(Math.max(0, match.at(-2) - 500), match.at(-2));
          const element = prefix.match(new RegExp(`${match[1]}\\.fillStyle=(\\w+)\\.strokeColor`))?.[1];
          if (!element) throw new Error('Excalidraw text link renderer no longer matches.');
          return `(/* oms-link-underline */ omsUnderlineCanvasLink(${match[1]}, ${element}, ${match[2]}[${match[3]}], ${match[4]}, ${match[3]}*${match[5]}+${match[6]}), ${match[0]})`;
        });
        if (source.includes('/* oms-link-underline */')) source += `
function omsUnderlineCanvasLink(context, element, line, x, baseline) {
  if (!element.link || !line.trim()) return;
  const width = context.measureText(line).width;
  const alignment = context.textAlign === 'center' ? .5 : context.textAlign === 'right' ? 1 : 0;
  const left = x - width * alignment, y = baseline + element.fontSize * .12;
  context.save();
  context.strokeStyle = context.fillStyle;
  context.lineWidth = Math.max(1, element.fontSize / 16);
  context.setLineDash([]);
  context.beginPath();
  context.moveTo(left, y);
  context.lineTo(left + width, y);
  context.stroke();
  context.restore();
}
`;
      }
      if (!source.includes('/* oms-link-svg */')) {
        source = source.replace(/(\w+)\.setAttribute\("font-family",\s*(\w+)\((\w+)\)\)([;,])/, (_, node, font, element, separator) =>
          `/* oms-link-svg */ ${node}.setAttribute("text-decoration", ${element}.link ? "underline" : "none")${separator}${node}.setAttribute("font-family", ${font}(${element}))${separator}`);
      }
      if (!source.includes('/* oms-link-no-icon */')) {
        source = source.replace(mode === 'dev'
          ? /(var renderLinkIcon = \(element, context, appState, elementsMap\) => \{)/
          : /(\w+=\{regularLink:null,elementLink:null\},\w+=\(\w+,\w+,\w+,\w+\)=>\{)/,
        '$1 /* oms-link-no-icon */ return;');
      }
      if (!source.includes('/* oms-link-no-icon-hit */')) {
        source = source.replace(mode === 'dev'
          ? /(var isPointHittingLinkIcon = \(element, elementsMap, appState, \[x, y\]\) => \{)/
          : /(\w+=\(\w+,\w+,\w+,\[\w+,\w+\]\)=>\{)(let \w+=4\/\w+\.zoom\.value)/,
        mode === 'dev' ? '$1 /* oms-link-no-icon-hit */ return false;' : '$1 /* oms-link-no-icon-hit */ return false; $2');
      }
      if (!source.includes('/* oms-link-text-hit */')) {
        source = source.replace(mode === 'dev'
          ? /!isMobile && appState\.viewModeEnabled && hitElementBoundingBox\(x, y, element, elementsMap\)/
          : /!\w+&&(\w+)\.viewModeEnabled&&(\w+\(\w+,\w+,\w+,\w+\))\?\!0:/,
        mode === 'dev' ? '/* oms-link-text-hit */ hitElementBoundingBox(x, y, element, elementsMap)' : '/* oms-link-text-hit */ $2?!0:');
      }
      for (const name of ['underline', 'svg', 'no-icon', 'no-icon-hit', 'text-hit']) {
        if (source.includes(`/* oms-link-${name} */`)) found.add(name);
      }
      if (source !== original) await writeFile(path, source);
    }
    if (found.size !== 5) throw new Error(`Excalidraw ${mode} link patch no longer matches (${[...found].join(', ')}). Review the library upgrade before building.`);
  }
}
