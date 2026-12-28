// Runs only inside the opaque-origin sandbox. Never import application services here.
import { ShaderMount, liquidMetalFragmentShader, flutedGlassFragmentShader, ditheringFragmentShader, meshGradientFragmentShader, getShaderColorFromString } from '@paper-design/shaders';
import createGlobe from 'cobe';
import { validateCodeComponent, type CodeComponent } from './model';
type Input = { code: CodeComponent; background: string; mode: 'light' | 'dark'; reduced: boolean; interactive: boolean };
const host = document.getElementById('creative')!;
let dispose = () => {}, generation = 0;
const color = (hex: string) => getShaderColorFromString(hex);
const rgb = (hex: string) => color(hex).slice(0, 3) as [number, number, number];
function loop(draw: (time: number, delta: number) => void, enabled: boolean) {
  let raf = 0, last = 0, elapsed = 0;
  const tick = (time: number) => { if (time - last >= 1000 / 30) { const delta = Math.min((time - (last || time)) / 1000, .1); last = time; elapsed += delta; draw(elapsed, delta); } raf = requestAnimationFrame(tick); };
  draw(0, 0); if (enabled) raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}
const sizing = { u_originX: .5, u_originY: .5, u_worldWidth: 0, u_worldHeight: 0, u_fit: 1, u_scale: 1, u_rotation: 0, u_offsetX: 0, u_offsetY: 0, u_imageAspectRatio: 1 };
async function paper(input: Input, generationId: number) {
  const { code: c, background } = input;
  let shader = meshGradientFragmentShader;
  let uniforms: Parameters<ShaderMount['setUniforms']>[0] = { ...sizing };
  if (c.id === 'liquid-metal') {
    shader = liquidMetalFragmentShader;
    Object.assign(uniforms, { u_colorBack: color(background), u_colorTint: color(c.colors[0]), u_repetition: 3.5, u_shiftRed: .12, u_shiftBlue: .12, u_contour: .4, u_softness: .22, u_distortion: c.intensity, u_angle: 35, u_shape: 4, u_isImage: false, u_scale: .8 });
  } else if (c.id === 'dithered-waves') {
    shader = ditheringFragmentShader;
    Object.assign(uniforms, { u_colorBack: color(background), u_colorFront: color(c.colors[0]), u_shape: 4, u_type: 3, u_pxSize: 1 + c.intensity * 3, u_scale: .7 });
  } else if (c.id === 'fluted-glass') {
    shader = flutedGlassFragmentShader;
    // Original gradient artwork, generated locally; no remote image fetches.
    const texture = document.createElement('canvas'); texture.width = 640; texture.height = 480;
    const ctx = texture.getContext('2d')!; ctx.fillStyle = background; ctx.fillRect(0, 0, 640, 480);
    c.colors.forEach((hex, i) => { const x = 130 + i * 200, y = i % 2 ? 130 : 340; const gradient = ctx.createRadialGradient(x, y, 0, x, y, 320); gradient.addColorStop(0, hex); gradient.addColorStop(1, hex + '00'); ctx.fillStyle = gradient; ctx.fillRect(0, 0, 640, 480); });
    const image = new Image(); image.src = texture.toDataURL(); await image.decode(); if (generationId !== generation) return;
    Object.assign(uniforms, { u_image: image, u_imageAspectRatio: 640 / 480, u_fit: 2, u_colorBack: color(background), u_colorShadow: color('#111322'), u_colorHighlight: color('#ffffff'), u_shadows: .35, u_highlights: .25, u_size: .14, u_angle: 0, u_distortion: c.intensity, u_shift: .1, u_blur: .08, u_edges: .1, u_marginLeft: 0, u_marginRight: 0, u_marginTop: 0, u_marginBottom: 0, u_stretch: .1, u_distortionShape: 2, u_shape: 1, u_grainMixer: 0, u_grainOverlay: .025 });
  } else Object.assign(uniforms, { u_colors: c.colors.map(color), u_colorsCount: c.colors.length, u_distortion: c.intensity, u_swirl: .5, u_grainMixer: 0, u_grainOverlay: .025 });
  const mount = new ShaderMount(host, shader, uniforms, { alpha: true, antialias: false }, 0, 8000, 1, 480 * 320 * 2);
  const stop = loop(time => { if (c.id === 'fluted-glass') mount.setUniforms({ u_shift: .12 + Math.sin(time * c.speed) * .22 }); else mount.setFrame(8000 + time * 1000 * c.speed); }, !input.reduced && c.speed > 0);
  return () => { stop(); mount.dispose(); };
}
function globe(input: Input) {
  const { code: c } = input;
  const canvas = document.createElement('canvas'); canvas.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;cursor:grab'; host.append(canvas);
  canvas.tabIndex = input.interactive ? 0 : -1; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Interactive globe. Drag or use arrow keys to rotate.');
  let phi = .6, theta = .25, dragging = false, x = 0, y = 0;
  const size = () => { const width = Math.max(1,host.clientWidth), height = Math.max(1,host.clientHeight), scale = Math.min(1,Math.sqrt(480*320/(width*height))); return {width:Math.round(width*scale),height:Math.round(height*scale)}; };
  const renderer = createGlobe(canvas, { ...size(), devicePixelRatio: 1.5, phi, theta, mapSamples: 14000, mapBrightness: 4, baseColor: rgb(c.colors[0]), markerColor: rgb(c.colors[1]), glowColor: rgb(c.colors[2]), dark: input.mode === 'dark' ? 1 : .2, diffuse: 1.4, scale: .85, markers: [{ location: [37.77,-122.42],size:.045 },{ location:[51.5,-.12],size:.045 },{ location:[1.35,103.82],size:.045 }], arcs: [{from:[37.77,-122.42],to:[51.5,-.12]},{from:[51.5,-.12],to:[1.35,103.82]}], arcColor: rgb(c.colors[1]), arcWidth: .6, arcHeight: .2 + c.intensity * .2 });
  const render = () => renderer.update({ phi, theta });
  canvas.onpointerdown = e => { dragging = true; x = e.clientX; y = e.clientY; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; };
  canvas.onpointermove = e => { if (dragging) { phi += (e.clientX-x)*.008; theta = Math.max(-1, Math.min(1, theta+(e.clientY-y)*.006)); x=e.clientX; y=e.clientY; render(); } };
  canvas.onpointerup = canvas.onpointercancel = () => { dragging = false; canvas.style.cursor = 'grab'; };
  canvas.onkeydown = e => { if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) { e.preventDefault(); phi += e.key === 'ArrowLeft' ? -.15 : e.key === 'ArrowRight' ? .15 : 0; theta = Math.max(-1,Math.min(1,theta+(e.key === 'ArrowUp' ? -.1 : e.key === 'ArrowDown' ? .1 : 0))); render(); } };
  const observer = new ResizeObserver(() => renderer.update(size())); observer.observe(host);
  const stop = loop((_time, delta) => { if (!dragging) { phi += delta * c.speed * .3; render(); } }, !input.reduced && c.speed > 0);
  return () => { stop(); observer.disconnect(); renderer.destroy(); };
}
function dock(input: Input) {
  const { code: c } = input, light = input.mode === 'light';
  const dock = document.createElement('nav'); dock.setAttribute('aria-label','Workspace dock');
  dock.style.cssText = `display:flex;gap:8px;padding:10px;border:1px solid ${light?'#ccd0d9':'#363945'};border-radius:18px;background:${light?'#ffffffdd':'#202229dd'};box-shadow:0 12px 30px #00000018;align-items:end`;
  host.style.display='grid';host.style.placeItems='center'; host.append(dock);
  // Small original line icons, kept as SVG rather than a font or external assets.
  const paths=['M3 10 12 3l9 7v10H3Z M9 20v-7h6v7','M3 6h7l2 3h9v11H3Z','M5 4h14v16H5Z M8 8h8M8 12h8M8 16h5','M4 5h16v12H9l-5 4Z','M12 3v4m0 10v4M3 12h4m10 0h4M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3'];
  const names=['Home','Projects','Documents','Messages','Settings']; let hover = -1, active = 0;
  const buttons=paths.map((path,i)=>{const button=document.createElement('button');button.title=names[i];button.setAttribute('aria-label',names[i]);button.innerHTML=`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;button.style.cssText=`position:relative;display:grid;place-items:center;width:46px;height:46px;border:0;border-radius:11px;color:${light?'#343947':'#dce0e9'};background:${light?'#f0f2f6':'#2c2f39'};cursor:pointer;transform-origin:center bottom;outline-offset:3px`;button.onpointerenter=button.onfocus=()=>{hover=i;paint(0);};button.onpointerleave=button.onblur=()=>{hover=-1;paint(0);};button.onclick=()=>{active=i;paint(0);};dock.append(button);return button;});
  function paint(time:number){buttons.forEach((button,i)=>{const distance=hover<0?5:Math.abs(hover-i);const lift=distance<2?(1-distance/2)*c.intensity:0;button.style.transform=`translateY(${-lift*12 + (hover<0&&!input.reduced?Math.sin(time*c.speed*2+i*.6)*c.intensity*2:0)}px) scale(${1+lift*.3})`;button.style.color=i===active?c.colors[0]:light?'#343947':'#dce0e9';button.setAttribute('aria-current',i===active?'page':'false');});}
  const observer = new ResizeObserver(()=>{dock.style.transform=`scale(${Math.min(1,host.clientWidth/310,host.clientHeight/100)})`;}); observer.observe(host);
  const stop = loop(paint,!input.reduced&&c.speed>0); return ()=>{stop();observer.disconnect();};
}
window.addEventListener('message', async event => {
  if (event.source !== parent || event.data?.type !== 'build-creative-update') return;
  const input = event.data.input as Input;
  try {
    validateCodeComponent(input.code);
    if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(input.background) || !['light','dark'].includes(input.mode) || typeof input.reduced !== 'boolean' || typeof input.interactive !== 'boolean') return;
    const id = ++generation; dispose(); host.replaceChildren(); host.removeAttribute('style');host.style.background=input.background;
    const cleanup = input.code.id === 'floating-dock' ? dock(input) : input.code.id === 'interactive-globe' ? globe(input) : await paper(input,id);
    if (id !== generation) { cleanup?.(); return; } dispose = cleanup ?? (()=>{});
    parent.postMessage({type:'build-creative-status',status:'ready'},'*');
  } catch { host.textContent='Preview unavailable — WebGL may be disabled.'; parent.postMessage({type:'build-creative-status',status:'error'},'*'); }
});
window.addEventListener('keydown', e => { if(e.key==='Escape') parent.postMessage({type:'build-creative-escape'},'*'); });
window.addEventListener('pagehide',()=>{generation++;dispose();});
parent.postMessage({type:'build-creative-ready'},'*');
