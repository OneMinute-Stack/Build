(function(){var e=8294400,t=class{parentElement;canvasElement;gl;program=null;uniformLocations={};fragmentShader;rafId=null;lastRenderTime=0;currentFrame=0;speed=0;currentSpeed=0;providedUniforms;mipmaps=[];hasBeenDisposed=!1;resolutionChanged=!0;textures=new Map;minPixelRatio;maxPixelCount;isSafari=a();uniformCache={};textureUnitMap=new Map;ownerDocument;constructor(t,n,r,a,o=0,s=0,c=2,l=e,u=[]){if(t?.nodeType===1)this.parentElement=t;else throw Error(`Paper Shaders: parent element must be an HTMLElement`);if(this.ownerDocument=t.ownerDocument,!this.ownerDocument.querySelector(`style[data-paper-shader]`)){let e=this.ownerDocument.createElement(`style`);e.innerHTML=i,e.setAttribute(`data-paper-shader`,``),this.ownerDocument.head.prepend(e)}let d=this.ownerDocument.createElement(`canvas`);this.canvasElement=d,this.parentElement.prepend(d),this.fragmentShader=n,this.providedUniforms=r,this.mipmaps=u,this.currentFrame=s,this.minPixelRatio=c,this.maxPixelCount=l;let f=d.getContext(`webgl2`,{antialias:!1,depth:!1,stencil:!1,...a});if(!f)throw Error(`Paper Shaders: WebGL is not supported in this browser`);this.gl=f,this.gl.pixelStorei(this.gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!0),this.initProgram(),this.setupPositionAttribute(),this.setupUniforms(),this.setUniformValues(this.providedUniforms),this.setupResizeObserver(),visualViewport?.addEventListener(`resize`,this.handleVisualViewportChange),this.setupIntersectionObserver(),this.setSpeed(o),this.parentElement.setAttribute(`data-paper-shader`,``),this.parentElement.paperShaderMount=this,this.ownerDocument.addEventListener(`visibilitychange`,this.handleDocumentVisibilityChange)}initProgram=()=>{let e=r(this.gl,`#version 300 es
precision mediump float;

layout(location = 0) in vec4 a_position;

uniform vec2 u_resolution;
uniform float u_pixelRatio;
uniform float u_imageAspectRatio;
uniform float u_originX;
uniform float u_originY;
uniform float u_worldWidth;
uniform float u_worldHeight;
uniform float u_fit;
uniform float u_scale;
uniform float u_rotation;
uniform float u_offsetX;
uniform float u_offsetY;

out vec2 v_objectUV;
out vec2 v_objectBoxSize;
out vec2 v_responsiveUV;
out vec2 v_responsiveBoxGivenSize;
out vec2 v_patternUV;
out vec2 v_patternBoxSize;
out vec2 v_imageUV;

vec3 getBoxSize(float boxRatio, vec2 givenBoxSize) {
  vec2 box = vec2(0.);
  // fit = none
  box.x = boxRatio * min(givenBoxSize.x / boxRatio, givenBoxSize.y);
  float noFitBoxWidth = box.x;
  if (u_fit == 1.) { // fit = contain
    box.x = boxRatio * min(u_resolution.x / boxRatio, u_resolution.y);
  } else if (u_fit == 2.) { // fit = cover
    box.x = boxRatio * max(u_resolution.x / boxRatio, u_resolution.y);
  }
  box.y = box.x / boxRatio;
  return vec3(box, noFitBoxWidth);
}

void main() {
  gl_Position = a_position;

  vec2 uv = gl_Position.xy * .5;
  vec2 boxOrigin = vec2(.5 - u_originX, u_originY - .5);
  vec2 givenBoxSize = vec2(u_worldWidth, u_worldHeight);
  givenBoxSize = max(givenBoxSize, vec2(1.)) * u_pixelRatio;
  float r = u_rotation * 3.14159265358979323846 / 180.;
  mat2 graphicRotation = mat2(cos(r), sin(r), -sin(r), cos(r));
  vec2 graphicOffset = vec2(-u_offsetX, u_offsetY);


  // ===================================================

  float fixedRatio = 1.;
  vec2 fixedRatioBoxGivenSize = vec2(
  (u_worldWidth == 0.) ? u_resolution.x : givenBoxSize.x,
  (u_worldHeight == 0.) ? u_resolution.y : givenBoxSize.y
  );

  v_objectBoxSize = getBoxSize(fixedRatio, fixedRatioBoxGivenSize).xy;
  vec2 objectWorldScale = u_resolution.xy / v_objectBoxSize;

  v_objectUV = uv;
  v_objectUV *= objectWorldScale;
  v_objectUV += boxOrigin * (objectWorldScale - 1.);
  v_objectUV += graphicOffset;
  v_objectUV /= u_scale;
  v_objectUV = graphicRotation * v_objectUV;

  // ===================================================

  v_responsiveBoxGivenSize = vec2(
  (u_worldWidth == 0.) ? u_resolution.x : givenBoxSize.x,
  (u_worldHeight == 0.) ? u_resolution.y : givenBoxSize.y
  );
  float responsiveRatio = v_responsiveBoxGivenSize.x / v_responsiveBoxGivenSize.y;
  vec2 responsiveBoxSize = getBoxSize(responsiveRatio, v_responsiveBoxGivenSize).xy;
  vec2 responsiveBoxScale = u_resolution.xy / responsiveBoxSize;

  #ifdef ADD_HELPERS
  v_responsiveHelperBox = uv;
  v_responsiveHelperBox *= responsiveBoxScale;
  v_responsiveHelperBox += boxOrigin * (responsiveBoxScale - 1.);
  #endif

  v_responsiveUV = uv;
  v_responsiveUV *= responsiveBoxScale;
  v_responsiveUV += boxOrigin * (responsiveBoxScale - 1.);
  v_responsiveUV += graphicOffset;
  v_responsiveUV /= u_scale;
  v_responsiveUV.x *= responsiveRatio;
  v_responsiveUV = graphicRotation * v_responsiveUV;
  v_responsiveUV.x /= responsiveRatio;

  // ===================================================

  float patternBoxRatio = givenBoxSize.x / givenBoxSize.y;
  vec2 patternBoxGivenSize = vec2(
  (u_worldWidth == 0.) ? u_resolution.x : givenBoxSize.x,
  (u_worldHeight == 0.) ? u_resolution.y : givenBoxSize.y
  );
  patternBoxRatio = patternBoxGivenSize.x / patternBoxGivenSize.y;

  vec3 boxSizeData = getBoxSize(patternBoxRatio, patternBoxGivenSize);
  v_patternBoxSize = boxSizeData.xy;
  float patternBoxNoFitBoxWidth = boxSizeData.z;
  vec2 patternBoxScale = u_resolution.xy / v_patternBoxSize;

  v_patternUV = uv;
  v_patternUV += graphicOffset / patternBoxScale;
  v_patternUV += boxOrigin;
  v_patternUV -= boxOrigin / patternBoxScale;
  v_patternUV *= u_resolution.xy;
  v_patternUV /= u_pixelRatio;
  if (u_fit > 0.) {
    v_patternUV *= (patternBoxNoFitBoxWidth / v_patternBoxSize.x);
  }
  v_patternUV /= u_scale;
  v_patternUV = graphicRotation * v_patternUV;
  v_patternUV += boxOrigin / patternBoxScale;
  v_patternUV -= boxOrigin;
  // x100 is a default multiplier between vertex and fragmant shaders
  // we use it to avoid UV presision issues
  v_patternUV *= .01;

  // ===================================================

  vec2 imageBoxSize;
  if (u_fit == 1.) { // contain
    imageBoxSize.x = min(u_resolution.x / u_imageAspectRatio, u_resolution.y) * u_imageAspectRatio;
  } else if (u_fit == 2.) { // cover
    imageBoxSize.x = max(u_resolution.x / u_imageAspectRatio, u_resolution.y) * u_imageAspectRatio;
  } else {
    imageBoxSize.x = min(10.0, 10.0 / u_imageAspectRatio * u_imageAspectRatio);
  }
  imageBoxSize.y = imageBoxSize.x / u_imageAspectRatio;
  vec2 imageBoxScale = u_resolution.xy / imageBoxSize;

  v_imageUV = uv;
  v_imageUV *= imageBoxScale;
  v_imageUV += boxOrigin * (imageBoxScale - 1.);
  v_imageUV += graphicOffset;
  v_imageUV /= u_scale;
  v_imageUV.x *= u_imageAspectRatio;
  v_imageUV = graphicRotation * v_imageUV;
  v_imageUV.x /= u_imageAspectRatio;

  v_imageUV += .5;
  v_imageUV.y = 1. - v_imageUV.y;
}`,this.fragmentShader);e&&(this.program=e,this.gl.useProgram(e))};setupPositionAttribute=()=>{let e=this.gl.getAttribLocation(this.program,`a_position`),t=this.gl.createBuffer();this.gl.bindBuffer(this.gl.ARRAY_BUFFER,t),this.gl.bufferData(this.gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),this.gl.STATIC_DRAW),this.gl.enableVertexAttribArray(e),this.gl.vertexAttribPointer(e,2,this.gl.FLOAT,!1,0,0)};setupUniforms=()=>{let e={u_time:this.gl.getUniformLocation(this.program,`u_time`),u_pixelRatio:this.gl.getUniformLocation(this.program,`u_pixelRatio`),u_resolution:this.gl.getUniformLocation(this.program,`u_resolution`)};Object.entries(this.providedUniforms).forEach(([t,n])=>{if(e[t]=this.gl.getUniformLocation(this.program,t),n instanceof HTMLImageElement){let n=`${t}AspectRatio`;e[n]=this.gl.getUniformLocation(this.program,n)}}),this.uniformLocations=e};renderScale=1;parentWidth=0;parentHeight=0;parentDevicePixelWidth=0;parentDevicePixelHeight=0;devicePixelsSupported=!1;intersectionObserver=null;isInViewport=!0;resizeObserver=null;setupResizeObserver=()=>{this.resizeObserver=new ResizeObserver(([e])=>{if(e?.borderBoxSize[0]){let t=e.devicePixelContentBoxSize?.[0];t!==void 0&&(this.devicePixelsSupported=!0,this.parentDevicePixelWidth=t.inlineSize,this.parentDevicePixelHeight=t.blockSize),this.parentWidth=e.borderBoxSize[0].inlineSize,this.parentHeight=e.borderBoxSize[0].blockSize}this.handleResize()}),this.resizeObserver.observe(this.canvasElement)};setupIntersectionObserver=()=>{let e=this.ownerDocument.defaultView;e?.IntersectionObserver&&(this.intersectionObserver=new e.IntersectionObserver(([e])=>{this.isInViewport=e?.isIntersecting??!0,this.updateCurrentSpeed()}),this.intersectionObserver.observe(this.parentElement))};handleVisualViewportChange=()=>{this.resizeObserver?.disconnect(),this.setupResizeObserver()};handleResize=()=>{let e=0,t=0,n=Math.max(1,window.devicePixelRatio),r=visualViewport?.scale??1;if(this.devicePixelsSupported){let i=Math.max(1,this.minPixelRatio/n);e=this.parentDevicePixelWidth*i*r,t=this.parentDevicePixelHeight*i*r}else{let i=Math.max(n,this.minPixelRatio)*r;if(this.isSafari){let e=o(this.ownerDocument);i*=Math.max(1,e)}e=Math.round(this.parentWidth)*i,t=Math.round(this.parentHeight)*i}let i=Math.sqrt(this.maxPixelCount)/Math.sqrt(e*t),a=Math.min(1,i),s=Math.round(e*a),c=Math.round(t*a),l=s/Math.round(this.parentWidth);(this.canvasElement.width!==s||this.canvasElement.height!==c||this.renderScale!==l)&&(this.renderScale=l,this.canvasElement.width=s,this.canvasElement.height=c,this.resolutionChanged=!0,this.gl.viewport(0,0,this.gl.canvas.width,this.gl.canvas.height),this.render(performance.now()))};render=e=>{if(this.hasBeenDisposed)return;if(this.program===null){console.warn(`Tried to render before program or gl was initialized`);return}let t=e-this.lastRenderTime;this.lastRenderTime=e,this.currentSpeed!==0&&(this.currentFrame+=t*this.currentSpeed),this.gl.clear(this.gl.COLOR_BUFFER_BIT),this.gl.uniform1f(this.uniformLocations.u_time,this.currentFrame*.001),this.resolutionChanged&&=(this.gl.uniform2f(this.uniformLocations.u_resolution,this.gl.canvas.width,this.gl.canvas.height),this.gl.uniform1f(this.uniformLocations.u_pixelRatio,this.renderScale),!1),this.gl.drawArrays(this.gl.TRIANGLES,0,6),this.currentSpeed===0?this.rafId=null:this.requestRender()};requestRender=()=>{this.rafId!==null&&cancelAnimationFrame(this.rafId),this.rafId=requestAnimationFrame(this.render)};setTextureUniform=(e,t)=>{if(!t.complete||t.naturalWidth===0)throw Error(`Paper Shaders: image for uniform ${e} must be fully loaded`);let{texture:n,textureUnit:r}=this.createTexture(e);this.gl.texImage2D(this.gl.TEXTURE_2D,0,this.gl.RGBA,this.gl.RGBA,this.gl.UNSIGNED_BYTE,t),this.mipmaps.includes(e)&&(this.gl.generateMipmap(this.gl.TEXTURE_2D),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MIN_FILTER,this.gl.LINEAR_MIPMAP_LINEAR));let i=this.gl.getError();if(i!==this.gl.NO_ERROR||n===null){console.error(`Paper Shaders: WebGL error when uploading texture:`,i);return}this.textures.set(e,n);let a=this.uniformLocations[e];if(a){this.gl.uniform1i(a,r);let n=`${e}AspectRatio`,i=this.uniformLocations[n];if(i){let e=t.naturalWidth/t.naturalHeight;this.gl.uniform1f(i,e)}}};createTexture=e=>{let t=this.textures.get(e);t&&this.gl.deleteTexture(t),this.textureUnitMap.has(e)||this.textureUnitMap.set(e,this.textureUnitMap.size);let n=this.textureUnitMap.get(e);this.gl.activeTexture(this.gl.TEXTURE0+n);let r=this.gl.createTexture();return this.gl.bindTexture(this.gl.TEXTURE_2D,r),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_S,this.gl.CLAMP_TO_EDGE),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_T,this.gl.CLAMP_TO_EDGE),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MIN_FILTER,this.gl.LINEAR),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MAG_FILTER,this.gl.LINEAR),{texture:r,textureUnit:n}};areUniformValuesEqual=(e,t)=>e===t?!0:Array.isArray(e)&&Array.isArray(t)&&e.length===t.length?e.every((e,n)=>this.areUniformValuesEqual(e,t[n])):!1;setUniformValues=e=>{Object.entries(e).forEach(([e,t])=>{let n=t;if(t instanceof HTMLImageElement&&(n=`${t.src.slice(0,200)}|${t.naturalWidth}x${t.naturalHeight}`),this.areUniformValuesEqual(this.uniformCache[e],n))return;this.uniformCache[e]=n;let r=this.uniformLocations[e];if(!r)console.warn(`Uniform location for ${e} not found`);else if(t instanceof HTMLImageElement)this.setTextureUniform(e,t);else if(Array.isArray(t)){let n=null,i=null;if(t[0]!==void 0&&Array.isArray(t[0])){let r=t[0].length;if(t.every(e=>e.length===r))n=t.flat(),i=r;else{console.warn(`All child arrays must be the same length for ${e}`);return}}else n=t,i=n.length;switch(i){case 2:this.gl.uniform2fv(r,n);break;case 3:this.gl.uniform3fv(r,n);break;case 4:this.gl.uniform4fv(r,n);break;case 9:this.gl.uniformMatrix3fv(r,!1,n);break;case 16:this.gl.uniformMatrix4fv(r,!1,n);break;default:console.warn(`Unsupported uniform array length: ${i}`)}}else typeof t==`number`?this.gl.uniform1f(r,t):typeof t==`boolean`?this.gl.uniform1i(r,+!!t):console.warn(`Unsupported uniform type for ${e}: ${typeof t}`)})};getCurrentFrame=()=>this.currentFrame;setFrame=e=>{this.currentFrame=e,this.lastRenderTime=performance.now(),this.renderUnlessAnimating()};setSpeed=(e=1)=>{this.speed=e,this.updateCurrentSpeed()};updateCurrentSpeed=()=>{this.setCurrentSpeed(this.ownerDocument.hidden||!this.isInViewport?0:this.speed)};setCurrentSpeed=e=>{this.currentSpeed=e,this.rafId===null&&e!==0&&(this.lastRenderTime=performance.now(),this.rafId=requestAnimationFrame(this.render)),this.rafId!==null&&e===0&&(cancelAnimationFrame(this.rafId),this.rafId=null)};setMaxPixelCount=(t=e)=>{this.maxPixelCount=t,this.handleResize()};setMinPixelRatio=(e=2)=>{this.minPixelRatio=e,this.handleResize()};setUniforms=e=>{this.setUniformValues(e),this.providedUniforms={...this.providedUniforms,...e},this.renderUnlessAnimating()};renderUnlessAnimating=()=>{this.rafId===null&&this.render(performance.now())};handleDocumentVisibilityChange=()=>{this.updateCurrentSpeed()};dispose=()=>{this.hasBeenDisposed=!0,this.rafId!==null&&(cancelAnimationFrame(this.rafId),this.rafId=null),this.gl&&this.program&&(this.textures.forEach(e=>{this.gl.deleteTexture(e)}),this.textures.clear(),this.gl.deleteProgram(this.program),this.program=null,this.gl.bindBuffer(this.gl.ARRAY_BUFFER,null),this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER,null),this.gl.bindRenderbuffer(this.gl.RENDERBUFFER,null),this.gl.bindFramebuffer(this.gl.FRAMEBUFFER,null),this.gl.getError()),this.gl.getExtension(`WEBGL_lose_context`)?.loseContext(),this.resizeObserver&&=(this.resizeObserver.disconnect(),null),this.intersectionObserver&&=(this.intersectionObserver.disconnect(),null),visualViewport?.removeEventListener(`resize`,this.handleVisualViewportChange),this.ownerDocument.removeEventListener(`visibilitychange`,this.handleDocumentVisibilityChange),this.uniformLocations={},this.canvasElement.remove(),delete this.parentElement.paperShaderMount}};function n(e,t,n){let r=e.createShader(t);return r?(e.shaderSource(r,n),e.compileShader(r),e.getShaderParameter(r,e.COMPILE_STATUS)?r:(console.error(`An error occurred compiling the shaders: `+e.getShaderInfoLog(r)),e.deleteShader(r),null)):null}function r(e,t,r){let i=e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.MEDIUM_FLOAT),a=i?i.precision:null;a&&a<23&&(t=t.replace(/precision\s+(lowp|mediump)\s+float;/g,`precision highp float;`),r=r.replace(/precision\s+(lowp|mediump)\s+float/g,`precision highp float`).replace(/\b(uniform|varying|attribute)\s+(lowp|mediump)\s+(\w+)/g,`$1 highp $3`));let o=n(e,e.VERTEX_SHADER,t),s=n(e,e.FRAGMENT_SHADER,r);if(!o||!s)return null;let c=e.createProgram();return c?(e.attachShader(c,o),e.attachShader(c,s),e.linkProgram(c),e.getProgramParameter(c,e.LINK_STATUS)?(e.detachShader(c,o),e.detachShader(c,s),e.deleteShader(o),e.deleteShader(s),c):(console.error(`Unable to initialize the shader program: `+e.getProgramInfoLog(c)),e.deleteProgram(c),e.deleteShader(o),e.deleteShader(s),null)):null}var i=`@layer paper-shaders {
  :where([data-paper-shader]) {
    isolation: isolate;
    position: relative;

    & > canvas {
      contain: strict;
      display: block;
      position: absolute;
      inset: 0;
      z-index: -1;
      width: 100%;
      height: 100%;
      border-radius: inherit;
      corner-shape: inherit;
    }
  }
}`;function a(){let e=navigator.userAgent.toLowerCase();return e.includes(`safari`)&&!e.includes(`chrome`)&&!e.includes(`android`)}function o(e){let t=visualViewport?.scale??1,n=visualViewport?.width??window.innerWidth,r=window.innerWidth-e.documentElement.clientWidth,i=t*n+r,a=outerWidth/i,o=Math.round(100*a);return o%5==0?o/100:o===33?1/3:o===67?2/3:o===133?4/3:a}var s=`
#define TWO_PI 6.28318530718
#define PI 3.14159265358979323846
`,c=`
vec2 rotate(vec2 uv, float th) {
  return mat2(cos(th), sin(th), -sin(th), cos(th)) * uv;
}
`,l=`
  float hash11(float p) {
    p = fract(p * 0.3183099) + 0.1;
    p *= p + 19.19;
    return fract(p * p);
  }
`,u=`
  float hash21(vec2 p) {
    p = fract(p * vec2(0.3183099, 0.3678794)) + 0.1;
    p += dot(p, p + 19.19);
    return fract(p.x * p.y);
  }
`,d=`
  color += 1. / 256. * (fract(sin(dot(.014 * gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453123) - .5);
`,f=`
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
    -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1;
  i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0))
    + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy),
      dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
`,p={maxColorCount:10},m=`#version 300 es
precision mediump float;

uniform float u_time;

uniform vec4 u_colors[${p.maxColorCount}];
uniform float u_colorsCount;

uniform float u_distortion;
uniform float u_swirl;
uniform float u_grainMixer;
uniform float u_grainOverlay;

in vec2 v_objectUV;
out vec4 fragColor;

${s}
${c}
${u}

float valueNoise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  float x1 = mix(a, b, u.x);
  float x2 = mix(c, d, u.x);
  return mix(x1, x2, u.y);
}

float noise(vec2 n, vec2 seedOffset) {
  return valueNoise(n + seedOffset);
}

vec2 getPosition(int i, float t) {
  float a = float(i) * .37;
  float b = .6 + fract(float(i) / 3.) * .9;
  float c = .8 + fract(float(i + 1) / 4.);

  float x = sin(t * b + a);
  float y = cos(t * c + a * 1.5);

  return .5 + .5 * vec2(x, y);
}

void main() {
  vec2 uv = v_objectUV;
  uv += .5;
  vec2 grainUV = uv * 1000.;

  float mixerGrain = 0.;
  if (u_grainMixer > 0.) {
    mixerGrain = .4 * u_grainMixer * (noise(grainUV, vec2(0.)) - .5);
  }

  const float firstFrameOffset = 41.5;
  float t = .5 * (u_time + firstFrameOffset);

  float radius = smoothstep(0., 1., length(uv - .5));
  float center = 1. - radius;
  for (float i = 1.; i <= 2.; i++) {
    uv.x += u_distortion * center / i * sin(t + i * .4 * smoothstep(.0, 1., uv.y)) * cos(.2 * t + i * 2.4 * smoothstep(.0, 1., uv.y));
    uv.y += u_distortion * center / i * cos(t + i * 2. * smoothstep(.0, 1., uv.x));
  }

  vec2 uvRotated = uv;
  uvRotated -= vec2(.5);
  float angle = 3. * u_swirl * radius;
  uvRotated = rotate(uvRotated, -angle);
  uvRotated += vec2(.5);

  vec3 color = vec3(0.);
  float opacity = 0.;
  float totalWeight = 0.;

  for (int i = 0; i < ${p.maxColorCount}; i++) {
    if (i >= int(u_colorsCount)) break;

    vec2 pos = getPosition(i, t) + mixerGrain;
    vec3 colorFraction = u_colors[i].rgb * u_colors[i].a;
    float opacityFraction = u_colors[i].a;

    float dist = length(uvRotated - pos);

    dist = pow(dist, 3.5);
    float weight = 1. / (dist + 1e-3);
    color += colorFraction * weight;
    opacity += opacityFraction * weight;
    totalWeight += weight;
  }

  color /= max(1e-4, totalWeight);
  opacity /= max(1e-4, totalWeight);

  if (u_grainOverlay > 0.) {
    float grainOverlay = valueNoise(rotate(grainUV, 1.) + vec2(3.));
    grainOverlay = mix(grainOverlay, valueNoise(rotate(grainUV, 2.) + vec2(-1.)), .5);
    grainOverlay = pow(grainOverlay, 1.3);

    float grainOverlayV = grainOverlay * 2. - 1.;
    vec3 grainOverlayColor = vec3(step(0., grainOverlayV));
    float grainOverlayStrength = (u_grainOverlay <= 1. ? u_grainOverlay : sqrt(u_grainOverlay)) * abs(grainOverlayV);
    grainOverlayStrength = pow(grainOverlayStrength, .8);
    color = mix(color, grainOverlayColor, min(1., .35 * grainOverlayStrength));

    opacity += .5 * grainOverlayStrength;
  }
  opacity = clamp(opacity, 0., 1.);

  fragColor = vec4(color, opacity);
}
`,h=`#version 300 es
precision mediump float;

uniform float u_time;

uniform vec2 u_resolution;
uniform float u_pixelRatio;
uniform float u_originX;
uniform float u_originY;
uniform float u_worldWidth;
uniform float u_worldHeight;
uniform float u_fit;
uniform float u_scale;
uniform float u_rotation;
uniform float u_offsetX;
uniform float u_offsetY;

uniform float u_pxSize;
uniform vec4 u_colorBack;
uniform vec4 u_colorFront;
uniform float u_shape;
uniform float u_type;

out vec4 fragColor;

${f}
${s}
${l}
${u}

float getSimplexNoise(vec2 uv, float t) {
  float noise = .5 * snoise(uv - vec2(0., .3 * t));
  noise += .5 * snoise(2. * uv + vec2(0., .32 * t));

  return noise;
}

const int bayer2x2[4] = int[4](0, 2, 3, 1);
const int bayer4x4[16] = int[16](
0, 8, 2, 10,
12, 4, 14, 6,
3, 11, 1, 9,
15, 7, 13, 5
);

const int bayer8x8[64] = int[64](
0, 32, 8, 40, 2, 34, 10, 42,
48, 16, 56, 24, 50, 18, 58, 26,
12, 44, 4, 36, 14, 46, 6, 38,
60, 28, 52, 20, 62, 30, 54, 22,
3, 35, 11, 43, 1, 33, 9, 41,
51, 19, 59, 27, 49, 17, 57, 25,
15, 47, 7, 39, 13, 45, 5, 37,
63, 31, 55, 23, 61, 29, 53, 21
);

float getBayerValue(vec2 uv, int size) {
  ivec2 pos = ivec2(fract(uv / float(size)) * float(size));
  int index = pos.y * size + pos.x;

  if (size == 2) {
    return float(bayer2x2[index]) / 4.0;
  } else if (size == 4) {
    return float(bayer4x4[index]) / 16.0;
  } else if (size == 8) {
    return float(bayer8x8[index]) / 64.0;
  }
  return 0.0;
}


void main() {
  float t = .5 * u_time;

  float pxSize = u_pxSize * u_pixelRatio;
  vec2 pxSizeUV = gl_FragCoord.xy - .5 * u_resolution;
  pxSizeUV /= pxSize;
  vec2 canvasPixelizedUV = (floor(pxSizeUV) + .5) * pxSize;
  vec2 normalizedUV = canvasPixelizedUV / u_resolution;

  vec2 ditheringNoiseUV = canvasPixelizedUV;
  vec2 shapeUV = normalizedUV;

  vec2 boxOrigin = vec2(.5 - u_originX, u_originY - .5);
  vec2 givenBoxSize = vec2(u_worldWidth, u_worldHeight);
  givenBoxSize = max(givenBoxSize, vec2(1.)) * u_pixelRatio;
  float r = u_rotation * PI / 180.;
  mat2 graphicRotation = mat2(cos(r), sin(r), -sin(r), cos(r));
  vec2 graphicOffset = vec2(-u_offsetX, u_offsetY);

  float patternBoxRatio = givenBoxSize.x / givenBoxSize.y;
  vec2 boxSize = vec2(
  (u_worldWidth == 0.) ? u_resolution.x : givenBoxSize.x,
  (u_worldHeight == 0.) ? u_resolution.y : givenBoxSize.y
  );
  
  if (u_shape > 3.5) {
    vec2 objectBoxSize = vec2(0.);
    // fit = none
    objectBoxSize.x = min(boxSize.x, boxSize.y);
    if (u_fit == 1.) { // fit = contain
      objectBoxSize.x = min(u_resolution.x, u_resolution.y);
    } else if (u_fit == 2.) { // fit = cover
      objectBoxSize.x = max(u_resolution.x, u_resolution.y);
    }
    objectBoxSize.y = objectBoxSize.x;
    vec2 objectWorldScale = u_resolution.xy / objectBoxSize;

    shapeUV *= objectWorldScale;
    shapeUV += boxOrigin * (objectWorldScale - 1.);
    shapeUV += vec2(-u_offsetX, u_offsetY);
    shapeUV /= u_scale;
    shapeUV = graphicRotation * shapeUV;
  } else {
    vec2 patternBoxSize = vec2(0.);
    // fit = none
    patternBoxSize.x = patternBoxRatio * min(boxSize.x / patternBoxRatio, boxSize.y);
    float patternWorldNoFitBoxWidth = patternBoxSize.x;
    if (u_fit == 1.) { // fit = contain
      patternBoxSize.x = patternBoxRatio * min(u_resolution.x / patternBoxRatio, u_resolution.y);
    } else if (u_fit == 2.) { // fit = cover
      patternBoxSize.x = patternBoxRatio * max(u_resolution.x / patternBoxRatio, u_resolution.y);
    }
    patternBoxSize.y = patternBoxSize.x / patternBoxRatio;
    vec2 patternWorldScale = u_resolution.xy / patternBoxSize;

    shapeUV += vec2(-u_offsetX, u_offsetY) / patternWorldScale;
    shapeUV += boxOrigin;
    shapeUV -= boxOrigin / patternWorldScale;
    shapeUV *= u_resolution.xy;
    shapeUV /= u_pixelRatio;
    if (u_fit > 0.) {
      shapeUV *= (patternWorldNoFitBoxWidth / patternBoxSize.x);
    }
    shapeUV /= u_scale;
    shapeUV = graphicRotation * shapeUV;
    shapeUV += boxOrigin / patternWorldScale;
    shapeUV -= boxOrigin;
    shapeUV += .5;
  }

  float shape = 0.;
  if (u_shape < 1.5) {
    // Simplex noise
    shapeUV *= .001;

    shape = 0.5 + 0.5 * getSimplexNoise(shapeUV, t);
    shape = smoothstep(0.3, 0.9, shape);

  } else if (u_shape < 2.5) {
    // Warp
    shapeUV *= .003;

    for (float i = 1.0; i < 6.0; i++) {
      shapeUV.x += 0.6 / i * cos(i * 2.5 * shapeUV.y + t);
      shapeUV.y += 0.6 / i * cos(i * 1.5 * shapeUV.x + t);
    }

    shape = .15 / max(0.001, abs(sin(t - shapeUV.y - shapeUV.x)));
    shape = smoothstep(0.02, 1., shape);

  } else if (u_shape < 3.5) {
    // Dots
    shapeUV *= .05;

    float stripeIdx = floor(2. * shapeUV.x / TWO_PI);
    float rand = hash11(stripeIdx * 10.);
    rand = sign(rand - .5) * pow(.1 + abs(rand), .4);
    shape = sin(shapeUV.x) * cos(shapeUV.y - 5. * rand * t);
    shape = pow(abs(shape), 6.);

  } else if (u_shape < 4.5) {
    // Sine wave
    shapeUV *= 4.;

    float wave = cos(.5 * shapeUV.x - 2. * t) * sin(1.5 * shapeUV.x + t) * (.75 + .25 * cos(3. * t));
    shape = 1. - smoothstep(-1., 1., shapeUV.y + wave);

  } else if (u_shape < 5.5) {
    // Ripple

    float dist = length(shapeUV);
    float waves = sin(pow(dist, 1.7) * 7. - 3. * t) * .5 + .5;
    shape = waves;

  } else if (u_shape < 6.5) {
    // Swirl

    float l = length(shapeUV);
    float angle = 6. * atan(shapeUV.y, shapeUV.x) + 4. * t;
    float twist = 1.2;
    float offset = 1. / pow(max(l, 1e-6), twist) + angle / TWO_PI;
    float mid = smoothstep(0., 1., pow(l, twist));
    shape = mix(0., fract(offset), mid);

  } else {
    // Sphere
    shapeUV *= 2.;

    float d = 1. - pow(length(shapeUV), 2.);
    vec3 pos = vec3(shapeUV, sqrt(max(0., d)));
    vec3 lightPos = normalize(vec3(cos(1.5 * t), .8, sin(1.25 * t)));
    shape = .5 + .5 * dot(lightPos, pos);
    shape *= step(0., d);
  }


  int type = int(floor(u_type));
  float dithering = 0.0;

  switch (type) {
    case 1: {
      dithering = step(hash21(ditheringNoiseUV), shape);
    } break;
    case 2:
    dithering = getBayerValue(pxSizeUV, 2);
    break;
    case 3:
    dithering = getBayerValue(pxSizeUV, 4);
    break;
    default :
    dithering = getBayerValue(pxSizeUV, 8);
    break;
  }

  dithering -= .5;
  float res = step(.5, shape + dithering);

  vec3 fgColor = u_colorFront.rgb * u_colorFront.a;
  float fgOpacity = u_colorFront.a;
  vec3 bgColor = u_colorBack.rgb * u_colorBack.a;
  float bgOpacity = u_colorBack.a;

  vec3 color = fgColor * res;
  float opacity = fgOpacity * res;

  color += bgColor * (1. - opacity);
  opacity += bgOpacity * (1. - opacity);

  fragColor = vec4(color, opacity);
}
`,g=`#version 300 es
precision mediump float;

uniform vec2 u_resolution;
uniform float u_pixelRatio;

uniform vec4 u_colorBack;
uniform vec4 u_colorShadow;
uniform vec4 u_colorHighlight;

uniform sampler2D u_image;
uniform float u_imageAspectRatio;

uniform float u_size;
uniform float u_shadows;
uniform float u_angle;
uniform float u_stretch;
uniform float u_shape;
uniform float u_distortion;
uniform float u_highlights;
uniform float u_distortionShape;
uniform float u_shift;
uniform float u_blur;
uniform float u_edges;
uniform float u_marginLeft;
uniform float u_marginRight;
uniform float u_marginTop;
uniform float u_marginBottom;
uniform float u_grainMixer;
uniform float u_grainOverlay;

in vec2 v_imageUV;

out vec4 fragColor;

${s}
${c}
${u}

float valueNoise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  float x1 = mix(a, b, u.x);
  float x2 = mix(c, d, u.x);
  return mix(x1, x2, u.y);
}

float getUvFrame(vec2 uv, float softness) {
  float aax = 2. * fwidth(uv.x);
  float aay = 2. * fwidth(uv.y);
  float left   = smoothstep(0., aax + softness, uv.x);
  float right  = 1. - smoothstep(1. - softness - aax, 1., uv.x);
  float bottom = smoothstep(0., aay + softness, uv.y);
  float top    = 1. - smoothstep(1. - softness - aay, 1., uv.y);
  return left * right * bottom * top;
}

const int MAX_RADIUS = 50;
vec4 getBlur(sampler2D tex, vec2 uv, vec2 texelSize, vec2 dir, float sigma) {
  if (sigma <= .5) return texture(tex, uv);
  int radius = int(min(float(MAX_RADIUS), ceil(3.0 * sigma)));

  float twoSigma2 = 2.0 * sigma * sigma;
  float gaussianNorm = 1.0 / sqrt(TWO_PI * sigma * sigma);

  vec4 sum = texture(tex, uv) * gaussianNorm;
  float weightSum = gaussianNorm;

  for (int i = 1; i <= MAX_RADIUS; i++) {
    if (i > radius) break;

    float x = float(i);
    float w = exp(-(x * x) / twoSigma2) * gaussianNorm;

    vec2 offset = dir * texelSize * x;
    vec4 s1 = texture(tex, uv + offset);
    vec4 s2 = texture(tex, uv - offset);

    sum += (s1 + s2) * w;
    weightSum += 2.0 * w;
  }

  return sum / weightSum;
}

vec2 rotateAspect(vec2 p, float a, float aspect) {
  p.x *= aspect;
  p = rotate(p, a);
  p.x /= aspect;
  return p;
}

float smoothFract(float x) {
  float f = fract(x);
  float w = fwidth(x);

  float edge = abs(f - 0.5) - 0.5;
  float band = smoothstep(-w, w, edge);

  return mix(f, 1.0 - f, band);
}

float marginMask(float t, float marginStart, float marginEnd, float edgeFrom, float edgeTo, float shift) {
  float fromStart = smoothstep(marginStart + edgeFrom, marginStart + edgeTo, t + shift);
  float fromEnd = smoothstep(marginEnd + edgeFrom, marginEnd + edgeTo, 1. - t + shift);
  return marginStart + marginEnd > 1. ? fromStart + fromEnd - fromStart * fromEnd : fromStart * fromEnd;
}

void main() {

  float patternRotation = -u_angle * PI / 180.;
  float patternSize = u_size <= 1. ? mix(200., 5., u_size) : 5. / u_size;
  float aaSize = min(u_size, 1.);

  vec2 uv = v_imageUV;

  vec2 uvMask = gl_FragCoord.xy / u_resolution.xy;
  float sw = .005;
  float mask =
  marginMask(uvMask.x, u_marginLeft, u_marginRight, 0., sw, sw) *
  marginMask(uvMask.y, u_marginBottom, u_marginTop, 0., sw, sw);
  float maskOuter =
  marginMask(uvMask.x, u_marginLeft, u_marginRight, -sw, 0., sw) *
  marginMask(uvMask.y, u_marginBottom, u_marginTop, -sw, 0., sw);
  float maskStroke = maskOuter - mask;
  float maskInner =
  marginMask(uvMask.x, u_marginLeft, u_marginRight, -2. * sw, 0., 0.) *
  marginMask(uvMask.y, u_marginBottom, u_marginTop, -2. * sw, 0., 0.);
  float maskStrokeInner = maskInner - mask;

  uv -= .5;
  uv *= patternSize;
  uv = rotateAspect(uv, patternRotation, u_imageAspectRatio);

  float curve = 0.;
  float patternY = uv.y / u_imageAspectRatio;
  if (u_shape > 4.5) {
    // pattern
    curve = .5 + .5 * sin(.5 * PI * uv.x) * cos(.5 * PI * patternY);
  } else if (u_shape > 3.5) {
    // zigzag
    curve = 10. * abs(fract(.1 * patternY) - .5);
  } else if (u_shape > 2.5) {
    // wave
    curve = 4. * sin(.23 * patternY);
  } else if (u_shape > 1.5) {
    // lines irregular
    curve = .5 + .5 * sin(.5 * uv.x) * sin(1.7 * uv.x);
  } else {
    // lines
  }

  vec2 UvToFract = uv + curve;
  vec2 fractOrigUV = fract(uv);
  vec2 floorOrigUV = floor(uv);

  float x = smoothFract(UvToFract.x);
  float xNonSmooth = fract(UvToFract.x) + .0001;

  float highlightsWidth = 2. * max(.001, fwidth(UvToFract.x));
  highlightsWidth += 2. * maskStrokeInner;
  float highlights = smoothstep(0., highlightsWidth, xNonSmooth);
  highlights *= smoothstep(1., 1. - highlightsWidth, xNonSmooth);
  highlights = 1. - highlights;
  highlights *= u_highlights;
  highlights = clamp(highlights, 0., 1.);
  highlights *= mask;

  float shadows = pow(x, 1.3);
  float distortion = 0.;
  float fadeX = 1.;
  float frameFade = 0.;

  float aa = fwidth(xNonSmooth);
  aa = max(aa, fwidth(uv.x));
  aa = max(aa, fwidth(UvToFract.x));
  aa = max(aa, .0001);

  if (u_distortionShape == 1.) {
    distortion = -pow(1.5 * x, 3.);
    distortion += (.5 - u_shift);

    frameFade = pow(1.5 * x, 3.);
    aa = max(.2, aa);
    aa += mix(.2, 0., aaSize);
    fadeX = smoothstep(0., aa, xNonSmooth) * smoothstep(1., 1. - aa, xNonSmooth);
    distortion = mix(.5, distortion, fadeX);
  } else if (u_distortionShape == 2.) {
    distortion = 2. * pow(x, 2.);
    distortion -= (.5 + u_shift);

    frameFade = pow(abs(x - .5), 4.);
    aa = max(.2, aa);
    aa += mix(.2, 0., aaSize);
    fadeX = smoothstep(0., aa, xNonSmooth) * smoothstep(1., 1. - aa, xNonSmooth);
    distortion = mix(.5, distortion, fadeX);
    frameFade = mix(1., frameFade, .5 * fadeX);
  } else if (u_distortionShape == 3.) {
    distortion = pow(2. * (xNonSmooth - .5), 6.);
    distortion -= .25;
    distortion -= u_shift;

    frameFade = 1. - 2. * pow(abs(x - .4), 2.);
    aa = .15;
    aa += mix(.1, 0., aaSize);
    fadeX = smoothstep(0., aa, xNonSmooth) * smoothstep(1., 1. - aa, xNonSmooth);
    frameFade = mix(1., frameFade, fadeX);

  } else if (u_distortionShape == 4.) {
    x = xNonSmooth;
    distortion = sin((x + .25) * TWO_PI);
    shadows = .5 + .5 * asin(distortion) / (.5 * PI);
    distortion *= .5;
    distortion -= u_shift;
    frameFade = .5 + .5 * sin(x * TWO_PI);
  } else if (u_distortionShape == 5.) {
    distortion -= pow(abs(x), .2) * x;
    distortion += .33;
    distortion -= 3. * u_shift;
    distortion *= .33;

    frameFade = .3 * (smoothstep(.0, 1., x));
    shadows = pow(x, 2.5);

    aa = max(.1, aa);
    aa += mix(.1, 0., aaSize);
    fadeX = smoothstep(0., aa, xNonSmooth) * smoothstep(1., 1. - aa, xNonSmooth);
    distortion *= fadeX;
  }

  vec2 dudx = dFdx(v_imageUV);
  vec2 dudy = dFdy(v_imageUV);
  vec2 grainUV = v_imageUV - .5;
  grainUV *= (.8 / vec2(length(dudx), length(dudy)));
  grainUV += .5;
  if (u_grainMixer > 0.) {
    float grain = valueNoise(grainUV);
    grain = smoothstep(.4, .7, grain);
    grain *= u_grainMixer;
    distortion = mix(distortion, 0., grain);
  }

  shadows = min(shadows, 1.);
  shadows += maskStrokeInner;
  shadows *= mask;
  shadows = min(shadows, 1.);
  shadows *= pow(u_shadows, 2.);
  shadows = clamp(shadows, 0., 1.);

  distortion *= 3. * u_distortion;
  frameFade *= u_distortion;

  fractOrigUV.x += distortion;
  floorOrigUV = rotateAspect(floorOrigUV, -patternRotation, u_imageAspectRatio);
  fractOrigUV = rotateAspect(fractOrigUV, -patternRotation, u_imageAspectRatio);

  uv = (floorOrigUV + fractOrigUV) / patternSize;
  uv += pow(maskStroke, 4.);

  uv += vec2(.5);

  uv = mix(v_imageUV, uv, smoothstep(0., .7, mask));
  float blur = mix(0., 50., u_blur);
  blur = mix(0., blur, smoothstep(.5, 1., mask));

  float edgeDistortion = mix(.0, .04, u_edges);
  edgeDistortion += .06 * frameFade * u_edges;
  edgeDistortion *= mask;
  float frame = getUvFrame(uv, edgeDistortion);

  float stretch = 1. - smoothstep(0., .5, xNonSmooth) * smoothstep(1., 1. - .5, xNonSmooth);
  stretch = pow(stretch, 2.);
  stretch *= mask;
  stretch *= getUvFrame(uv, .1 + .05 * mask * frameFade);
  uv.y = mix(uv.y, .5, u_stretch * stretch);

  vec4 image = getBlur(u_image, uv, 1. / u_resolution / u_pixelRatio, vec2(0., 1.), blur);
  vec4 backColor = u_colorBack;
  backColor.rgb *= backColor.a;
  vec4 highlightColor = u_colorHighlight;
  highlightColor.rgb *= highlightColor.a;
  vec4 shadowColor = u_colorShadow;

  vec3 color = highlightColor.rgb * highlights;
  float opacity = highlightColor.a * highlights;

  shadows = mix(shadows * shadowColor.a, 0., highlights);
  color = mix(color, shadowColor.rgb * shadowColor.a, .5 * shadows);
  color += .5 * pow(shadows, .5) * shadowColor.rgb;
  opacity += shadows;
  color = clamp(color, vec3(0.), vec3(1.));
  opacity = clamp(opacity, 0., 1.);

  color += image.rgb * (1. - opacity) * frame;
  opacity += image.a * (1. - opacity) * frame;

  color += backColor.rgb * (1. - opacity);
  opacity += backColor.a * (1. - opacity);

  if (u_grainOverlay > 0.) {
    float grainOverlay = valueNoise(rotate(grainUV, 1.) + vec2(3.));
    grainOverlay = mix(grainOverlay, valueNoise(rotate(grainUV, 2.) + vec2(-1.)), .5);
    grainOverlay = pow(grainOverlay, 1.3);

    float grainOverlayV = grainOverlay * 2. - 1.;
    vec3 grainOverlayColor = vec3(step(0., grainOverlayV));
    float grainOverlayStrength = (u_grainOverlay <= 1. ? u_grainOverlay : sqrt(u_grainOverlay)) * abs(grainOverlayV);
    grainOverlayStrength = pow(grainOverlayStrength, .8);
    grainOverlayStrength *= mask;
    color = mix(color, grainOverlayColor, min(1., .35 * grainOverlayStrength));

    opacity += .5 * grainOverlayStrength;
  }
  opacity = clamp(opacity, 0., 1.);

  fragColor = vec4(color, opacity);
}
`,_=`#version 300 es
precision mediump float;

uniform sampler2D u_image;

uniform vec2 u_resolution;
uniform float u_time;

uniform vec4 u_colorBack;
uniform vec4 u_colorTint;

uniform float u_softness;
uniform float u_repetition;
uniform float u_shiftRed;
uniform float u_shiftBlue;
uniform float u_distortion;
uniform float u_contour;
uniform float u_angle;

uniform float u_shape;
uniform bool u_isImage;

in vec2 v_objectUV;
in vec2 v_responsiveUV;
in vec2 v_responsiveBoxGivenSize;
in vec2 v_imageUV;

out vec4 fragColor;

${s}
${c}
${f}

float getColorChanges(float c1, float c2, float stripe_p, vec3 w, float blur, float bump, float tint) {

  float ch = mix(c2, c1, smoothstep(.0, 2. * blur, stripe_p));

  float border = w[0];
  ch = mix(ch, c2, smoothstep(border, border + 2. * blur, stripe_p));

  if (u_isImage == true) {
    bump = smoothstep(.2, .8, bump);
  }
  border = w[0] + .4 * (1. - bump) * w[1];
  ch = mix(ch, c1, smoothstep(border, border + 2. * blur, stripe_p));

  border = w[0] + .5 * (1. - bump) * w[1];
  ch = mix(ch, c2, smoothstep(border, border + 2. * blur, stripe_p));

  border = w[0] + w[1];
  ch = mix(ch, c1, smoothstep(border, border + 2. * blur, stripe_p));

  float gradient_t = (stripe_p - w[0] - w[1]) / w[2];
  float gradient = mix(c1, c2, smoothstep(0., 1., gradient_t));
  ch = mix(ch, gradient, smoothstep(border, border + .5 * blur, stripe_p));

  // Tint color is applied with color burn blending
  ch = mix(ch, 1. - min(1., (1. - ch) / max(tint, 0.0001)), u_colorTint.a);
  return ch;
}

float getImgFrame(vec2 uv, float th) {
  float frame = 1.;
  frame *= smoothstep(0., th, uv.y);
  frame *= 1.0 - smoothstep(1. - th, 1., uv.y);
  frame *= smoothstep(0., th, uv.x);
  frame *= 1.0 - smoothstep(1. - th, 1., uv.x);
  return frame;
}

float blurEdge3x3(sampler2D tex, vec2 uv, vec2 dudx, vec2 dudy, float radius, float centerSample) {
  vec2 texel = 1.0 / vec2(textureSize(tex, 0));
  vec2 r = radius * texel;

  float w1 = 1.0, w2 = 2.0, w4 = 4.0;
  float norm = 16.0;
  float sum = w4 * centerSample;

  sum += w2 * textureGrad(tex, uv + vec2(0.0, -r.y), dudx, dudy).r;
  sum += w2 * textureGrad(tex, uv + vec2(0.0, r.y), dudx, dudy).r;
  sum += w2 * textureGrad(tex, uv + vec2(-r.x, 0.0), dudx, dudy).r;
  sum += w2 * textureGrad(tex, uv + vec2(r.x, 0.0), dudx, dudy).r;

  sum += w1 * textureGrad(tex, uv + vec2(-r.x, -r.y), dudx, dudy).r;
  sum += w1 * textureGrad(tex, uv + vec2(r.x, -r.y), dudx, dudy).r;
  sum += w1 * textureGrad(tex, uv + vec2(-r.x, r.y), dudx, dudy).r;
  sum += w1 * textureGrad(tex, uv + vec2(r.x, r.y), dudx, dudy).r;

  return sum / norm;
}

float lst(float edge0, float edge1, float x) {
  return clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
}

void main() {

  const float firstFrameOffset = 2.8;
  float t = .3 * (u_time + firstFrameOffset);

  vec2 uv = v_imageUV;
  vec2 dudx = dFdx(v_imageUV);
  vec2 dudy = dFdy(v_imageUV);
  vec4 img = textureGrad(u_image, uv, dudx, dudy);

  if (u_isImage == false) {
    uv = v_objectUV + .5;
    uv.y = 1. - uv.y;
  }

  float cycleWidth = u_repetition;
  float edge = 0.;
  float contOffset = 1.;

  vec2 rotatedUV = uv - vec2(.5);
  float angle = (-u_angle + 70.) * PI / 180.;
  float cosA = cos(angle);
  float sinA = sin(angle);
  rotatedUV = vec2(
  rotatedUV.x * cosA - rotatedUV.y * sinA,
  rotatedUV.x * sinA + rotatedUV.y * cosA
  ) + vec2(.5);

  // u_contour is applied in 2 separate ranges:
  // - 0 to .4 sets the edge hardness, saturated above .4 (both branches below)
  // - .5 to 1 warps the stripes direction along the edges, inactive below .5 (see u_contour range 2)
  if (u_isImage == true) {
    float edgeRaw = img.r;
    edge = blurEdge3x3(u_image, uv, dudx, dudy, 6., edgeRaw);
    edge = pow(edge, 1.6);
    edge *= mix(0.0, 1.0, smoothstep(0.0, 0.4, u_contour));
  } else {
    if (u_shape < 1.) {
      // full-fill on canvas
      vec2 borderUV = v_responsiveUV + .5;
      float ratio = v_responsiveBoxGivenSize.x / v_responsiveBoxGivenSize.y;
      vec2 mask = min(borderUV, 1. - borderUV);
      vec2 pixel_thickness = min(250. / v_responsiveBoxGivenSize, vec2(.5));
      float maskX = smoothstep(0.0, pixel_thickness.x, mask.x);
      float maskY = smoothstep(0.0, pixel_thickness.y, mask.y);
      maskX = pow(maskX, .25);
      maskY = pow(maskY, .25);
      edge = clamp(1. - maskX * maskY, 0., 1.);

      uv = v_responsiveUV;
      if (ratio > 1.) {
        uv.y /= ratio;
      } else {
        uv.x *= ratio;
      }
      uv += .5;
      uv.y = 1. - uv.y;

      cycleWidth *= 2.;
      contOffset = 1.5;

    } else if (u_shape < 2.) {
      // circle
      vec2 shapeUV = uv - .5;
      shapeUV *= .67;
      edge = pow(clamp(3. * length(shapeUV), 0., 1.), 18.);
    } else if (u_shape < 3.) {
      // daisy
      vec2 shapeUV = uv - .5;
      shapeUV *= 1.68;

      float r = length(shapeUV) * 2.;
      float a = atan(shapeUV.y, shapeUV.x) + .2;
      r *= (1. + .05 * sin(3. * a + 2. * t));
      float f = abs(cos(a * 3.));
      edge = smoothstep(f, f + .7, r);
      edge *= edge;

      uv *= .8;
      cycleWidth *= 1.6;

    } else if (u_shape < 4.) {
      // diamond
      vec2 shapeUV = uv - .5;
      shapeUV = rotate(shapeUV, .25 * PI);
      shapeUV *= 1.42;
      shapeUV += .5;
      vec2 mask = min(shapeUV, 1. - shapeUV);
      vec2 pixel_thickness = vec2(.15);
      float maskX = smoothstep(0.0, pixel_thickness.x, mask.x);
      float maskY = smoothstep(0.0, pixel_thickness.y, mask.y);
      maskX = pow(maskX, .25);
      maskY = pow(maskY, .25);
      edge = clamp(1. - maskX * maskY, 0., 1.);
    } else if (u_shape < 5.) {
      // metaballs
      vec2 shapeUV = uv - .5;
      shapeUV *= 1.3;
      edge = 0.;
      for (int i = 0; i < 5; i++) {
        float fi = float(i);
        float speed = 1.5 + 2./3. * sin(fi * 12.345);
        float angle = -fi * 1.5;
        vec2 dir1 = vec2(cos(angle), sin(angle));
        vec2 dir2 = vec2(cos(angle + 1.57), sin(angle + 1.));
        vec2 traj = .4 * (dir1 * sin(t * speed + fi * 1.23) + dir2 * cos(t * (speed * 0.7) + fi * 2.17));
        float d = length(shapeUV + traj);
        edge += pow(1.0 - clamp(d, 0.0, 1.0), 4.0);
      }
      edge = 1. - smoothstep(.65, .9, edge);
      edge = pow(edge, 4.);
    }

    edge = mix(smoothstep(.9 - 2. * fwidth(edge), .9, edge), edge, smoothstep(0.0, 0.4, u_contour));

  }

  float opacity = 0.;
  if (u_isImage == true) {
    opacity = img.g;
    float frame = getImgFrame(v_imageUV, 0.);
    opacity *= frame;
  } else {
    opacity = 1. - smoothstep(.9 - 2. * fwidth(edge), .9, edge);
    if (u_shape < 2.) {
      edge = 1.2 * edge;
    } else if (u_shape < 5.) {
      edge = 1.8 * pow(edge, 1.5);
    }
  }

  float diagBLtoTR = rotatedUV.x - rotatedUV.y;
  float diagTLtoBR = rotatedUV.x + rotatedUV.y;

  vec3 color = vec3(0.);
  vec3 color1 = vec3(.98, 0.98, 1.);
  vec3 color2 = vec3(.1, .1, .1 + .1 * smoothstep(.7, 1.3, diagTLtoBR));

  vec2 grad_uv = uv - .5;

  float dist = length(grad_uv + vec2(0., .2 * diagBLtoTR));
  grad_uv = rotate(grad_uv, (.25 - .2 * diagBLtoTR) * PI);
  float direction = grad_uv.x;

  float bump = pow(1.8 * dist, 1.2);
  bump = 1. - bump;
  bump *= pow(uv.y, .3);


  float thin_strip_1_ratio = .12 / cycleWidth * (1. - .4 * bump);
  float thin_strip_2_ratio = .07 / cycleWidth * (1. + .4 * bump);
  float wide_strip_ratio = (1. - thin_strip_1_ratio - thin_strip_2_ratio);

  float thin_strip_1_width = cycleWidth * thin_strip_1_ratio;
  float thin_strip_2_width = cycleWidth * thin_strip_2_ratio;

  float noise = snoise(uv - t);

  edge += (1. - edge) * u_distortion * noise;

  direction += diagBLtoTR;
  direction -= 2. * noise * diagBLtoTR * (smoothstep(0., 1., edge) * (1.0 - smoothstep(0., 1., edge)));
  // u_contour range 2
  direction *= mix(1., 1. - edge, smoothstep(.5, 1., u_contour));
  direction -= 1.7 * edge * smoothstep(.5, 1., u_contour);
  direction += .2 * pow(u_contour, 4.) * (1.0 - smoothstep(0., 1., edge));

  bump *= clamp(pow(uv.y, .1), .3, 1.);
  direction *= (.1 + (1.1 - edge) * bump);

  direction *= (.4 + .6 * (1.0 - smoothstep(.5, 1., edge)));
  direction += .18 * (smoothstep(.1, .2, uv.y) * (1.0 - smoothstep(.2, .4, uv.y)));
  direction += .03 * (smoothstep(.1, .2, 1. - uv.y) * (1.0 - smoothstep(.2, .4, 1. - uv.y)));

  direction *= (.5 + .5 * pow(uv.y, 2.));
  direction *= cycleWidth;
  direction -= t;


  float colorDispersion = (1. - bump);
  colorDispersion = clamp(colorDispersion, 0., 1.);
  float dispersionRed = colorDispersion;
  dispersionRed += .03 * bump * noise;
  dispersionRed += 5. * (smoothstep(-.1, .2, uv.y) * (1.0 - smoothstep(.1, .5, uv.y))) * (smoothstep(.4, .6, bump) * (1.0 - smoothstep(.4, 1., bump)));
  dispersionRed -= diagBLtoTR;

  float dispersionBlue = colorDispersion;
  dispersionBlue *= 1.3;
  dispersionBlue += (smoothstep(0., .4, uv.y) * (1.0 - smoothstep(.1, .8, uv.y))) * (smoothstep(.4, .6, bump) * (1.0 - smoothstep(.4, .8, bump)));
  dispersionBlue -= .2 * edge;

  dispersionRed *= (u_shiftRed / 20.);
  dispersionBlue *= (u_shiftBlue / 20.);

  float blur = 0.;
  float rExtraBlur = 0.;
  float gExtraBlur = 0.;
  if (u_isImage == true) {
    float softness = 0.05 * u_softness;
    blur = softness + .5 * smoothstep(1., 10., u_repetition) * smoothstep(.0, 1., edge);
    float smallCanvasT = 1.0 - smoothstep(100., 500., min(u_resolution.x, u_resolution.y));
    blur += smallCanvasT * smoothstep(.0, 1., edge);
    rExtraBlur = softness * (0.05 + .1 * (u_shiftRed / 20.) * bump);
    gExtraBlur = softness * 0.05 / max(0.001, abs(1. - diagBLtoTR));
  } else {
    blur = u_softness / 15.;
  }

  vec3 w = vec3(thin_strip_1_width, thin_strip_2_width, wide_strip_ratio);
  w[1] -= .02 * smoothstep(.0, 1., edge + bump);
  float stripe_r = fract(direction + dispersionRed);
  float r = getColorChanges(color1.r, color2.r, stripe_r, w, blur + fwidth(stripe_r) + rExtraBlur, bump, u_colorTint.r);
  float stripe_g = fract(direction);
  float g = getColorChanges(color1.g, color2.g, stripe_g, w, blur + fwidth(stripe_g) + gExtraBlur, bump, u_colorTint.g);
  float stripe_b = fract(direction - dispersionBlue);
  float b = getColorChanges(color1.b, color2.b, stripe_b, w, blur + fwidth(stripe_b), bump, u_colorTint.b);

  color = vec3(r, g, b);
  color *= opacity;

  vec3 bgColor = u_colorBack.rgb * u_colorBack.a;
  color = color + bgColor * (1. - opacity);
  opacity = opacity + u_colorBack.a * (1. - opacity);

  ${d}

  fragColor = vec4(color, opacity);
}
`;function v(e){if(Array.isArray(e))return e.length===4?e:e.length===3?[...e,1]:w;if(typeof e!=`string`)return w;let t,n,r,i=1;if(e.startsWith(`#`))[t,n,r,i]=y(e);else if(e.startsWith(`rgb`)){let a=b(e);if(a===null)return w;[t,n,r,i]=a}else if(e.startsWith(`hsl`)){let a=x(e);if(a===null)return w;[t,n,r,i]=S(a)}else return console.error(`Unsupported color format`,e),w;return[C(t,0,1),C(n,0,1),C(r,0,1),C(i,0,1)]}function y(e){return e=e.replace(/^#/,``),(e.length===3||e.length===4)&&(e=e.split(``).map(e=>e+e).join(``)),e.length===6&&(e+=`ff`),/^[0-9a-f]{8}$/i.test(e)?[parseInt(e.slice(0,2),16)/255,parseInt(e.slice(2,4),16)/255,parseInt(e.slice(4,6),16)/255,parseInt(e.slice(6,8),16)/255]:(console.warn(`Invalid hex color`),w)}function b(e){let t=e.match(/^rgba?\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([0-9.]+))?\s*\)$/i);return t?[parseInt(t[1]??`0`)/255,parseInt(t[2]??`0`)/255,parseInt(t[3]??`0`)/255,t[4]===void 0?1:parseFloat(t[4])]:null}function x(e){let t=e.match(/^hsla?\s*\(\s*(\d+)\s*,\s*(\d+)%\s*,\s*(\d+)%\s*(?:,\s*([0-9.]+))?\s*\)$/i);return t?[parseInt(t[1]??`0`),parseInt(t[2]??`0`),parseInt(t[3]??`0`),t[4]===void 0?1:parseFloat(t[4])]:null}function S(e){let[t,n,r,i]=e,a=t/360,o=n/100,s=r/100,c,l,u;if(n===0)c=l=u=s;else{let e=(e,t,n)=>(n<0&&(n+=1),n>1&&--n,n<1/6?e+(t-e)*6*n:n<.5?t:n<2/3?e+(t-e)*(2/3-n)*6:e),t=s<.5?s*(1+o):s+o-s*o,n=2*s-t;c=e(n,t,a+1/3),l=e(n,t,a),u=e(n,t,a-1/3)}return[c,l,u,i]}var C=(e,t,n)=>Math.min(Math.max(e,t),n),w=[.5,.5,.5,1];function T(e,t,n){let r=e.createShader(t);return e.shaderSource(r,n),e.compileShader(r),e.getShaderParameter(r,e.COMPILE_STATUS)?r:(e.deleteShader(r),null)}function ee(e,t,n){let r=T(e,e.VERTEX_SHADER,t),i=T(e,e.FRAGMENT_SHADER,n);if(!r||!i)return null;let a=e.createProgram();return e.attachShader(a,r),e.attachShader(a,i),e.linkProgram(a),e.getProgramParameter(a,e.LINK_STATUS)?(e.deleteShader(r),e.deleteShader(i),a):(e.deleteProgram(a),null)}function te(e,t,n){let r={};for(let i of n)r[i]=e.getUniformLocation(t,i);return r}function ne(e,t,n){let r={};for(let i of n)r[i]=e.getAttribLocation(t,i);return r}function re(e){let t={},n={},r={},i=document.createElement(`style`);function a(t,n,r,i){let a=t[n];a||(a=document.createElement(`div`),a.style.cssText=`position:absolute;width:1px;height:1px;pointer-events:none;anchor-name:`+r,e.append(a),t[n]=a),a.style.left=100*i.x+`%`,a.style.top=100*i.y+`%`}return document.head.append(i),{m:function(e,n){let i={};for(let o of e){let e=o.id;if(!e)continue;let s=n(o.location);i[e]=1,a(t,e,`--cobe-`+e,s),s.visible?r[`--cobe-visible-`+e]=`N`:delete r[`--cobe-visible-`+e]}for(let e in t)i[e]||(t[e].remove(),delete t[e],delete r[`--cobe-visible-`+e])},a:function(e,t){let i={};for(let o of e){let e=o.id;if(!e)continue;let s=t(o);i[e]=1,a(n,e,`--cobe-arc-`+e,s),s.visible?r[`--cobe-visible-arc-`+e]=`N`:delete r[`--cobe-visible-arc-`+e]}for(let e in n)i[e]||(n[e].remove(),delete n[e],delete r[`--cobe-visible-arc-`+e])},r:function(){for(let e in t)t[e].remove();for(let e in n)n[e].remove();i.remove()},s:function(){let e=``;for(let t in r)e+=t+`:`+r[t]+`;`;let t=`:root{`+e+`}`;t!==i.textContent&&(i.textContent=t)}}}var{PI:E,sin:D,cos:O}=Math,ie=`attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}`,ae=`precision highp float;uniform vec2 v,x,u;uniform vec3 F,y;uniform vec4 o;uniform float m,z,A,G;uniform sampler2D B;float w;mat3 H(float a,float b){float d=cos(a),e=cos(b),f=sin(a),g=sin(b);return mat3(e,g*f,-g*d,0,d,f,g,e*-f,e*d);}float c;vec2 C(vec3 d,float n,out float I){float q=max(2.,floor(log2(2.236068*m*3.141593*(1.-d.y*d.y))*.72021)),p=9.;vec2 i=floor(pow(1.618034,q)/2.236068*vec2(1,1.618034)+.5),e=fract((i+1.)*.618034)*6.283185-3.883222,f=-2.*i,g=vec2(n,d.y/c-1.),r=floor(vec2(f.y*g.x-e.y*(g.y*m+1.),-f.x*g.x+e.x*(g.y*m+1.))/(e.x*f.y-f.x*e.y)),s;for(float j=0.;j<4.;j+=1.){vec2 t=vec2(mod(j,2.),floor(j*.5));float k=dot(i,r+t),h=c*(1.-2.*k*w);if(abs(h)>sin(c*3.141593*.5))continue;float a=abs(k),b=0.;a>=16384.?(a-=16384.,b+=.868872):0.,a>=8192.?(a-=8192.,b+=.934436):0.,a>=4096.?(a-=4096.,b+=.467218):0.,a>=2048.?(a-=2048.,b+=.733609):0.,a>=1024.?(a-=1024.,b+=.866804):0.,a>=512.?(a-=512.,b+=.433402):0.,a>=256.?(a-=256.,b+=.216701):0.,a>=128.?(a-=128.,b+=.108351):0.,a>=64.?(a-=64.,b+=.554175):0.,a>=32.?(a-=32.,b+=.777088):0.,a>=16.?(a-=16.,b+=.888544):0.,a>=8.?(a-=8.,b+=.944272):0.,a>=4.?(a-=4.,b+=.472136):0.,a>=2.?(a-=2.,b+=.236068):0.,a>=1.?(a-=1.,b+=.618034):0.;float l=sqrt(1.-h*h),D=fract(b)*sign(k)*6.283185;b=atan(d.x,d.z)+c*(mod(D-n+3.141593,6.283185)-3.141593);float E=length(d-vec3(l*sin(b),h,l*cos(b)));if(E<p)p=E,s=vec2(D,asin(h)/c);}I=p/c;return s;}void main(){w=1./m;vec2 e=1./v,b=(gl_FragCoord.xy*e*2.-1.)/z-x*vec2(1,-1)*e;b.x*=v.x*e.y;float i=dot(b,b),j=0.;vec4 p=vec4(0);c=max(1.-G,.01);float k=u.y*c;vec2 d=b/.8-vec2(0,sin(k)*(1./c-1.));float l=1.-dot(d,d)*c*c;vec3 a=vec3(d*c,sqrt(l));float f=a.z;a=a*H(k,0.);float n=atan(a.x,a.z);if(l>=0.&&abs(a.y)<=sin(c*3.141593*.5)&&abs(n)<=c*3.141593){float g;vec4 q=vec4(0);vec2 h=C(a,mod(u.x-n/c+4.712389,6.283185)-3.141593,g);float r=max(texture2D(B,vec2(.5-h.x/6.283185,-(h.y/3.141593+.5))).x,A),s=r*smoothstep(8e-3,0.,g)*pow(f,o.y)*o.x;q+=vec4(F*(mix((1.-s)*pow(f,.4),s,o.z)+.1)+pow(1.-f,4.)*y,1),p+=q*(1.+o.w)*.5;}else if(i>.64){float t=sqrt(.2/(i-.64));j=smoothstep(.5,1.,t/(t+1.))*c;}gl_FragColor=p+vec4(j*y,j);}`,oe=`varying vec4 s,j,y;attribute vec2 I;attribute vec3 J,Q;attribute float G,R;uniform vec2 m,K;uniform float D,A,v,t,i,B;void main(){float c=max(1.-B,.01),h=.8/c,e=h+t,k=A*c,l=cos(D),n=sin(D),o=cos(k),f=sin(k);vec3 a=J;float p=l*a.x+n*a.z,q=l*a.z-n*a.x,g=c*asin(clamp(a.y,-1.,1.)),r=abs(p)+abs(q)>0.?c*atan(p,q):0.;vec3 b=vec3(cos(g)*sin(r),sin(g),cos(g)*cos(r)),d=vec3(b.x,o*b.y-f*b.z,f*b.y+o*b.z);vec2 w=vec2(d.x*e,d.y*e+f*(h-.8));float u=G*(i<1.?.52:.42),z=i>0.?u:0.;if(d.z<-z/e&&(t<=0.||length(d.xy)*e+z<h)){gl_Position=vec4(2,2,0,1);return;}float C=m.y/m.x;vec2 x=w+I*u,E=x*vec2(C,1)*v+K*vec2(1,-1)*v/m;gl_Position=vec4(E,0,1),s=vec4(x,w),j=vec4(d,G),y=vec4(Q,R);}`,se=`precision highp float;varying vec4 s,j,y;uniform vec2 m;uniform float A,v,t,i,B;uniform vec3 M,S;uniform vec2 F;void main(){float c=j.w*.5;if(c<=0.)discard;float d=max(1.-B,.01),e=.8/d,f=e+t,n=A*d,o=cos(n),g=sin(n);vec2 h=(s.xy-vec2(0,g*(e-.8)))/f;float k=dot(h,h),p=e/f;bool C=t>0.&&k>p*p;float l=0.;vec3 u=vec3(0);if(i>0.&&k<=1.){float b=sqrt(1.-k),E=C&&j.z<0.?-b:b;vec3 a=vec3(h,E);bool w=true;if(d<1.){vec3 x=vec3(a.x,o*a.y+g*a.z,-g*a.y+o*a.z);w=abs(x.y)>sin(d*3.141593*.5)||abs(atan(x.x,x.z))>d*3.141593?false:w;}if(w){float N=length(a-j.xyz)*(f/.8);if(N<c){float T=b>0.?pow(b,F.y)*F.x:0.;l=min(1.,(1.-smoothstep(0.,c,N))*T);float q=1.-b,O=q*q;u=O*O*S;}}}float z=0.;if(i<1.&&(j.z>=0.||length(j.xy)*f>=e)){float U=length(s.xy-s.zw),V=clamp(3./(m.y*v),c*.01,c*.5);z=1.-smoothstep(c-V,c,U);}float r=mix(z,l,i);if(r<=0.)discard;vec3 P=y.w>.5?y.xyz:M,W=P+u*(i*l/r);gl_FragColor=vec4(W,r);}`,ce=`varying vec3 l;varying float m,y,z,h;attribute vec3 i,n,T;attribute float D,E,U;attribute vec2 o,p;uniform vec2 j,F;uniform float G,H,k,I,V;mat3 J(float a,float b){float c=cos(a),d=cos(b),e=sin(a),f=sin(b);return mat3(d,f*e,-f*c,0,c,e,f,d*-e,d*c);}vec3 q(vec3 c,vec3 d,vec3 e,float a){float b=1.-a;return b*b*c+2.*b*a*d+a*a*e;}float g,A,r,B;vec3 s(vec3 a){float d=length(a),f=.8/g;h=B+mod(atan(a.x,a.z)-B+3.141593,6.283186)-3.141593;float b=g*asin(clamp(a.y/d,-1.,1.)),e=g*h;vec3 c=vec3(cos(b)*sin(e),sin(b),cos(b)*cos(e))*(f+d-.8);return vec3(c.x,A*c.y-r*(c.z+.8-f),r*c.y+A*c.z);}void main(){mat3 a=J(0.,G);g=max(1.-V,.01);float K=H*g;A=cos(K),r=sin(K);float d=.8+I;vec3 e=i*d,f=n*d,t=i+n;float u=length(t);vec3 L=u>1e-3?t/u:vec3(0,1,0),v=L*(.8+D),M=a*i;B=atan(M.x,M.z);float w=mix(p.x,p.y,o.x);vec3 N=s(a*q(e,v,f,w+1e-3)),b=s(a*q(e,v,f,w));vec2 c=N.xy-b.xy;float x=length(c);vec2 O=x>0.?vec2(-c.y,c.x)/x:vec2(1,0);float P=j.x/j.y;vec2 Q=b.xy*vec2(1./P,1)*k+F*vec2(1,-1)*k/j,W=Q+O*E*o.y*k;gl_Position=vec4(W,0,1),l=T,m=U,y=b.z,z=length(b.xy-vec2(0,r*(.8/g-.8)))*g/.8,h=g<.5?abs(h)/3.141593:0.;}`,le=`precision highp float;varying vec3 l;varying float m,y,z,h;uniform vec3 S;void main(){if(y<0.&&z<1.)discard;if(h>1.)discard;vec3 a=m>.5?l:S;gl_FragColor=vec4(a,1);}`,k=.8,A=void 0;function j([e,t]){let n=e*E/180,r=t*E/180-E,i=O(n);return[-i*O(r),D(n),i*D(r)]}var M=(e,t)=>{let n={alpha:!0,stencil:!1,antialias:!0,depth:!1,preserveDrawingBuffer:!1,...t.context},r=e.getContext(`webgl2`,n),i=!!r;if(r||=e.getContext(`webgl`,n),!r)return{destroy:()=>{},update:()=>{}};let a=i?null:r.getExtension(`ANGLE_instanced_arrays`),o=t.devicePixelRatio||1;e.width=t.width*o,e.height=t.height*o;let s=t.phi||0,c=t.theta||0,l=t.markers||[],u=t.arcs||[],d=t.mapSamples||1e4,f=t.mapBrightness??1,p=t.mapBaseBrightness||0,m=t.baseColor||[1,1,1],h=t.markerColor||[1,.5,0],g=t.glowColor||[1,1,1],_=t.arcColor||[.3,.6,1],v=t.arcWidth??1,y=t.arcHeight??.2,b=t.diffuse??1,x=t.dark||0,S=t.opacity??1,C=t.offset||[0,0],w=t.scale||1,T=t.markerElevation??.05,M=t.markerSurface,N=t.flatten||0,P=ee(r,ie,ae),F=ee(r,oe,se),I=ee(r,ce,le);if(!P)return{destroy:()=>{},update:()=>{}};let L=r.createBuffer();r.bindBuffer(r.ARRAY_BUFFER,L),r.bufferData(r.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),r.STATIC_DRAW);let R=r.createBuffer();r.bindBuffer(r.ARRAY_BUFFER,R);let z=[];for(let e=0;e<=32;e++){let t=e/32;z.push(t,-1,t,1)}r.bufferData(r.ARRAY_BUFFER,new Float32Array(z),r.STATIC_DRAW);let B=r.createBuffer(),V=r.createBuffer(),H=te(r,P,[`v`,`u`,`m`,`z`,`x`,`F`,`y`,`o`,`A`,`B`,`G`]),U=te(r,F,[`D`,`A`,`m`,`v`,`K`,`M`,`S`,`F`,`t`,`i`,`B`]),W=ne(r,F,[`I`,`J`,`G`,`Q`,`R`]),G=te(r,I,[`G`,`H`,`j`,`k`,`F`,`S`,`I`,`V`]),K=ne(r,I,[`o`,`i`,`n`,`D`,`E`,`T`,`U`,`p`]),q=r.getAttribLocation(P,`a`),J=r.createTexture();r.bindTexture(r.TEXTURE_2D,J),r.texImage2D(r.TEXTURE_2D,0,r.RGB,1,1,0,r.RGB,r.UNSIGNED_BYTE,new Uint8Array([0,0,0])),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_MIN_FILTER,r.NEAREST),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_MAG_FILTER,r.NEAREST);let Y=new Image;function ue({progress:e}){return e?.length?e:[0,e??1]}Y.onload=()=>{r.bindTexture(r.TEXTURE_2D,J),r.texImage2D(r.TEXTURE_2D,0,r.RGB,r.RGB,r.UNSIGNED_BYTE,Y),r.generateMipmap(r.TEXTURE_2D),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_MIN_FILTER,r.NEAREST),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_MAG_FILTER,r.NEAREST),r.activeTexture(r.TEXTURE0),r.bindTexture(r.TEXTURE_2D,J),ge({})},Y.src=`data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQAAAACAAQAAAADMzoqnAAAEDElEQVR42tTUMWzdRBzH8a+fQ5yhxGWiCNQ3diRslYrq7EsHdhH2gVYdYAB8AcSEKPuSrmzdVeldYIiYsouhrkDNglqnQfSquP4hy+d7Z+c1GVjgu9RqP/3f+d69hy7oPwg2C3X99FrQwAwwolgNLKii6+bu68CX9FVT8I0Hl4F3DImyMWi51oMuRyoZvio9OJYkkwSQWN6XzP2rA3gsSSdbnaIr444k1bnlGSpkOJQk13lggwz1nZoUl6vRkQctkAmuvpCvxBXyNYUcMNfLPQUg2nkEDFDolaJoS/lc0dKAynsjsJH1Dw9v1fOahsT/D18LRf+w8ZHNKyB7qVEDaGjILJCPQFHB/M+PJTnaHWwHnJY114E3qrR7RDXApbW61JDjNpD8mEiSKXuQ3lGoSmpgDUpJdekANtN9hUxSQddc6k4H4LNUy+rE9iCX1EimA/EpNYnpgT8rusfFCNDXj33Z8aSMwN/4EkkL/WKHYUce/MWQpHvat8OwXQ/+iMGpnB/2ai951AMbL/GbdvrHhdu758EPMVBDV/HrYZ0dqG9zBSh/vvvi4PfhowhJUt2Dr99dyIP6yghUPeCtPQ/qnSUow5Zvzj7Z04m62q2tAIoANhQOs/mgHgHjP1jwwF2zAeSSBrpvhgmbhDKpGXZz8lx97RqhdenhAEIty1LV68sX1rMzICmrdS8llUfqaohaVLMlWPQ33xH1qIou3+J0V5KeE3WrWg/vq0ey3Ygn9KUGyKrUBnDYgVIGn6UDdieAZ7LzpliusN2BY7sZwJFM7uZPiEtk1gI4EXk1r9eJKwxL0JDbt90YpG4JTmtykzVjQARkyUzapIy6vgQtZGb2BZa4K8WD8DV2pGZ2PWFULhe+xjXp9uxysk3cuhog8QCbklhGlQr3oQKbmK0zoAJu5D3gTfs5U1DjF7HApq0ZpyUwQLY/AYm/Qqm/jOnByX3iwj+obQCSg5P1KZCJACdP053JEnLRUhw/vdFOJzTRZtnJ0HRCG70u70Hx4DyQGwpD1BSAvWQnoAEo5BjaGR+13Bik3xJXeFDKbfkr8v1KILnbfuZ3xM2l2gO/Sx0SlwXwuAeJBDNCqQel9qvhLwyMQNWD3WpY064ChXbtsOtqbQys/6XsQSnVjEDLaMIUZGo8mBztFMzb1wJ3EfD3oAlnPwVV/6e7CNQD2B2/RS7bg+3wk7KYAKbNKy5fBDYi0DAtM2xGvGZFl0bzpiWWrQjYs8Bwm1Aeg5CNJrCi1ETAcH7FhYALuvqvQW44v9Twf8hwfjlxmWXah0TN8urKnFGJi++OujQGDb5UOu5BS1Th/EqZltVngCbZMNWoAXKF4hGf6q4kBxQrgcKOEk0DmMtXhcdQC7b4Z8R0aUcVAACmec3sn2VLEQAAAABJRU5ErkJggg==`;let X=0;function de(e){let t=O(s),n=D(s);return[t*e[0]+n*e[2],e[1],t*e[2]-n*e[0]]}function fe(t,n=Math.atan2(t[0],t[2])){let r=Math.max(1-N,.01),i=k/r,a=c*r,s=O(a),l=D(a),u=Math.hypot(...t),d=n+(Math.atan2(t[0],t[2])-n+3*E)%(2*E)-E,f=r*Math.asin(t[1]/u),p=r*d,m=i+u-k,h=O(f)*D(p)*m,g=D(f)*m,_=O(f)*O(p)*m,v=s*g-l*(_+k-i),y=pe();return{x:(h/(e.width/e.height)*y+C[0]*y*o/e.width+1)/2,y:(-v*y+C[1]*y*o/e.height+1)/2,visible:(l*g+s*_>=0||Math.hypot(h,v-l*(i-k))>=i)&&(r>=.5||Math.abs(d)<=E)}}function pe(){let t=Math.max(1-N,.01),n=e.width/e.height,r=D(Math.min(t*E,E/2))/t,i=D(t*E/2)/t;return w*Math.min(n/r,1/i)/Math.min(n,1)}function me(e){let t=j(e),n=k+T;return fe(de([t[0]*n,t[1]*n,t[2]*n]))}function he(e){let t=j(e.from),n=j(e.to),r=[t[0]+n[0],t[1]+n[1],t[2]+n[2]],i=(r[0]**2+r[1]**2+r[2]**2)**.5;if(i<.001)return null;let a=.25*(k+T)+.5*(k+y+T)/i,o=de(t),s=fe(de([r[0]*a,r[1]*a,r[2]*a]),Math.atan2(o[0],o[2])),[c,l]=ue(e);return s.visible&&=c<=.5&&l>=.5,s}function Z(e,t,n,o,s){e<0||(r.enableVertexAttribArray(e),r.vertexAttribPointer(e,t,r.FLOAT,!1,n,o),i?r.vertexAttribDivisor(e,s):a&&a.vertexAttribDivisorANGLE(e,s))}let Q=document.createElement(`div`);Q.style.cssText=`position:relative;width:100%;height:100%`,e.parentElement?.insertBefore(Q,e),Q.append(e);let $=re(Q);function ge(t){t.phi!=A&&(s=t.phi),t.theta!=A&&(c=t.theta),t.markers&&function(e){l=e;let t=new Float32Array(8*l.length);l.forEach((e,n)=>{t.set([...j(e.location),e.size,...e.color||[0,0,0],+!!e.color],8*n)}),r.bindBuffer(r.ARRAY_BUFFER,B),r.bufferData(r.ARRAY_BUFFER,t,r.DYNAMIC_DRAW)}(t.markers),t.arcs&&function(e){u=e,X=u.length;let t=new Float32Array(14*u.length);u.forEach((e,n)=>{t.set([...j(e.from),...j(e.to),y+T,.005*v,...e.color||[0,0,0],+!!e.color,...ue(e)],14*n)}),r.bindBuffer(r.ARRAY_BUFFER,V),r.bufferData(r.ARRAY_BUFFER,t,r.DYNAMIC_DRAW)}(t.arcs),t.width&&t.height&&(e.width=t.width*o,e.height=t.height*o),t.mapSamples!=A&&(d=t.mapSamples),t.mapBrightness!=A&&(f=t.mapBrightness),t.mapBaseBrightness!=A&&(p=t.mapBaseBrightness),t.baseColor!=A&&(m=t.baseColor),t.markerColor!=A&&(h=t.markerColor),t.glowColor!=A&&(g=t.glowColor),t.arcColor!=A&&(_=t.arcColor),t.arcWidth!=A&&(v=t.arcWidth),t.arcHeight!=A&&(y=t.arcHeight),t.diffuse!=A&&(b=t.diffuse),t.dark!=A&&(x=t.dark),t.opacity!=A&&(S=t.opacity),t.offset!=A&&(C=t.offset),t.scale!=A&&(w=t.scale),t.markerElevation!=A&&(T=t.markerElevation),`markerSurface`in t&&(M=t.markerSurface),t.flatten!=A&&(N=t.flatten);let n=pe();if($.m(l,me),$.a(u,he),$.s(),r.viewport(0,0,e.width,e.height),r.clearColor(0,0,0,0),r.clear(r.COLOR_BUFFER_BIT),r.enable(r.BLEND),r.blendFunc(r.SRC_ALPHA,r.ONE_MINUS_SRC_ALPHA),r.useProgram(P),r.bindBuffer(r.ARRAY_BUFFER,L),r.enableVertexAttribArray(q),r.vertexAttribPointer(q,2,r.FLOAT,!1,0,0),i?r.vertexAttribDivisor(q,0):a&&a.vertexAttribDivisorANGLE(q,0),r.uniform2f(H.v,e.width,e.height),r.uniform2f(H.u,s,c),r.uniform1f(H.m,d),r.uniform1f(H.z,n),r.uniform2f(H.x,C[0]*o,C[1]*o),r.uniform3fv(H.F,m),r.uniform3fv(H.y,g),r.uniform4f(H.o,f,b,x,S),r.uniform1f(H.A,p),r.uniform1i(H.B,0),r.uniform1f(H.G,N),r.activeTexture(r.TEXTURE0),r.bindTexture(r.TEXTURE_2D,J),r.drawArrays(r.TRIANGLES,0,6),I&&X>0){if(r.useProgram(I),r.bindBuffer(r.ARRAY_BUFFER,R),K.o>=0&&(r.enableVertexAttribArray(K.o),r.vertexAttribPointer(K.o,2,r.FLOAT,!1,0,0),i?r.vertexAttribDivisor(K.o,0):a&&a.vertexAttribDivisorANGLE(K.o,0)),r.bindBuffer(r.ARRAY_BUFFER,V),Z(K.i,3,56,0,1),Z(K.n,3,56,12,1),Z(K.D,1,56,24,1),Z(K.E,1,56,28,1),Z(K.T,3,56,32,1),Z(K.U,1,56,44,1),Z(K.p,2,56,48,1),r.uniform1f(G.G,s),r.uniform1f(G.H,c),r.uniform2f(G.j,e.width,e.height),r.uniform1f(G.k,n),r.uniform2f(G.F,C[0]*o,C[1]*o),r.uniform3fv(G.S,_),r.uniform1f(G.I,T),r.uniform1f(G.V,N),i)r.drawArraysInstanced(r.TRIANGLE_STRIP,0,66,X);else if(a)a.drawArraysInstancedANGLE(r.TRIANGLE_STRIP,0,66,X);else for(let e=0;e<X;e++)r.drawArrays(r.TRIANGLE_STRIP,0,66)}if(F&&l.length>0){r.blendFuncSeparate(r.SRC_ALPHA,r.ONE_MINUS_SRC_ALPHA,r.ONE,r.ONE_MINUS_SRC_ALPHA),r.useProgram(F),r.bindBuffer(r.ARRAY_BUFFER,L),W.I>=0&&(r.enableVertexAttribArray(W.I),r.vertexAttribPointer(W.I,2,r.FLOAT,!1,0,0),i?r.vertexAttribDivisor(W.I,0):a&&a.vertexAttribDivisorANGLE(W.I,0)),r.bindBuffer(r.ARRAY_BUFFER,B),Z(W.J,3,32,0,1),Z(W.G,1,32,12,1),Z(W.Q,3,32,16,1),Z(W.R,1,32,28,1),r.uniform1f(U.D,s),r.uniform1f(U.A,c),r.uniform2f(U.m,e.width,e.height),r.uniform1f(U.v,n),r.uniform2f(U.K,C[0]*o,C[1]*o),r.uniform3fv(U.M,h),r.uniform3fv(U.S,g),r.uniform2f(U.F,f,b),r.uniform1f(U.t,T);let t=Math.min(Math.max(T/.03,0),1);r.uniform1f(U.i,M==A?1-t*t*(3-2*t):Math.min(Math.max(M,0),1)),r.uniform1f(U.B,N),function(e){if(i)r.drawArraysInstanced(r.TRIANGLES,0,6,e);else if(a)a.drawArraysInstancedANGLE(r.TRIANGLES,0,6,e);else for(let t=0;t<e;t++)r.drawArrays(r.TRIANGLES,0,6)}(l.length)}}return ge({markers:l,arcs:u}),{update:ge,destroy:()=>{Y.onload=null,r.deleteTexture(J),r.deleteBuffer(L),r.deleteBuffer(R),r.deleteBuffer(B),r.deleteBuffer(V),r.deleteProgram(P),F&&r.deleteProgram(F),I&&r.deleteProgram(I),$.r()}}},N=[`liquid-metal`,`fluted-glass`,`dithered-waves`,`mesh-gradient`,`floating-dock`,`interactive-globe`],P={"liquid-metal":1,"fluted-glass":3,"dithered-waves":1,"mesh-gradient":4,"floating-dock":1,"interactive-globe":3};function F(e){if(!e||typeof e!=`object`||Array.isArray(e))throw Error(`Invalid code component`);let t=e;if(!N.includes(t.id)||t.version!==1||Object.keys(t).some(e=>![`id`,`version`,`colors`,`speed`,`intensity`].includes(e)))throw Error(`Unsupported code component implementation`);if(!Array.isArray(t.colors)||t.colors.length!==P[t.id]||!t.colors.every(e=>typeof e==`string`&&/^#[0-9a-f]{6}$/i.test(e)))throw Error(`Invalid component colors`);if(!Number.isFinite(t.speed)||t.speed<0||t.speed>2||!Number.isFinite(t.intensity)||t.intensity<0||t.intensity>1)throw Error(`Invalid component animation parameters`)}var I=document.getElementById(`creative`),L=()=>{},R=0,z=e=>v(e),B=e=>z(e).slice(0,3);function V(e,t){let n=0,r=0,i=0,a=t=>{if(t-r>=1e3/30){let n=Math.min((t-(r||t))/1e3,.1);r=t,i+=n,e(i,n)}n=requestAnimationFrame(a)};return e(0,0),t&&(n=requestAnimationFrame(a)),()=>cancelAnimationFrame(n)}var H={u_originX:.5,u_originY:.5,u_worldWidth:0,u_worldHeight:0,u_fit:1,u_scale:1,u_rotation:0,u_offsetX:0,u_offsetY:0,u_imageAspectRatio:1};async function U(e,n){let{code:r,background:i}=e,a=m,o={...H};if(r.id===`liquid-metal`)a=_,Object.assign(o,{u_colorBack:z(i),u_colorTint:z(r.colors[0]),u_repetition:3.5,u_shiftRed:.12,u_shiftBlue:.12,u_contour:.4,u_softness:.22,u_distortion:r.intensity,u_angle:35,u_shape:4,u_isImage:!1,u_scale:.8});else if(r.id===`dithered-waves`)a=h,Object.assign(o,{u_colorBack:z(i),u_colorFront:z(r.colors[0]),u_shape:4,u_type:3,u_pxSize:1+r.intensity*3,u_scale:.7});else if(r.id===`fluted-glass`){a=g;let e=document.createElement(`canvas`);e.width=640,e.height=480;let t=e.getContext(`2d`);t.fillStyle=i,t.fillRect(0,0,640,480),r.colors.forEach((e,n)=>{let r=130+n*200,i=n%2?130:340,a=t.createRadialGradient(r,i,0,r,i,320);a.addColorStop(0,e),a.addColorStop(1,e+`00`),t.fillStyle=a,t.fillRect(0,0,640,480)});let s=new Image;if(s.src=e.toDataURL(),await s.decode(),n!==R)return;Object.assign(o,{u_image:s,u_imageAspectRatio:640/480,u_fit:2,u_colorBack:z(i),u_colorShadow:z(`#111322`),u_colorHighlight:z(`#ffffff`),u_shadows:.35,u_highlights:.25,u_size:.14,u_angle:0,u_distortion:r.intensity,u_shift:.1,u_blur:.08,u_edges:.1,u_marginLeft:0,u_marginRight:0,u_marginTop:0,u_marginBottom:0,u_stretch:.1,u_distortionShape:2,u_shape:1,u_grainMixer:0,u_grainOverlay:.025})}else Object.assign(o,{u_colors:r.colors.map(z),u_colorsCount:r.colors.length,u_distortion:r.intensity,u_swirl:.5,u_grainMixer:0,u_grainOverlay:.025});let s=new t(I,a,o,{alpha:!0,antialias:!1},0,8e3,1,307200),c=V(e=>{r.id===`fluted-glass`?s.setUniforms({u_shift:.12+Math.sin(e*r.speed)*.22}):s.setFrame(8e3+e*1e3*r.speed)},!e.reduced&&r.speed>0);return()=>{c(),s.dispose()}}function W(e){let{code:t}=e,n=document.createElement(`canvas`);n.style.cssText=`width:100%;height:100%;display:block;touch-action:none;cursor:grab`,I.append(n),n.tabIndex=e.interactive?0:-1,n.setAttribute(`role`,`img`),n.setAttribute(`aria-label`,`Interactive globe. Drag or use arrow keys to rotate.`);let r=.6,i=.25,a=!1,o=0,s=0,c=()=>{let e=Math.max(1,I.clientWidth),t=Math.max(1,I.clientHeight),n=Math.min(1,Math.sqrt(153600/(e*t)));return{width:Math.round(e*n),height:Math.round(t*n)}},l=M(n,{...c(),devicePixelRatio:1.5,phi:r,theta:i,mapSamples:14e3,mapBrightness:4,baseColor:B(t.colors[0]),markerColor:B(t.colors[1]),glowColor:B(t.colors[2]),dark:e.mode===`dark`?1:.2,diffuse:1.4,scale:.85,markers:[{location:[37.77,-122.42],size:.045},{location:[51.5,-.12],size:.045},{location:[1.35,103.82],size:.045}],arcs:[{from:[37.77,-122.42],to:[51.5,-.12]},{from:[51.5,-.12],to:[1.35,103.82]}],arcColor:B(t.colors[1]),arcWidth:.6,arcHeight:.2+t.intensity*.2}),u=()=>l.update({phi:r,theta:i});n.onpointerdown=e=>{a=!0,o=e.clientX,s=e.clientY,n.setPointerCapture(e.pointerId),n.style.cursor=`grabbing`},n.onpointermove=e=>{a&&(r+=(e.clientX-o)*.008,i=Math.max(-1,Math.min(1,i+(e.clientY-s)*.006)),o=e.clientX,s=e.clientY,u())},n.onpointerup=n.onpointercancel=()=>{a=!1,n.style.cursor=`grab`},n.onkeydown=e=>{[`ArrowLeft`,`ArrowRight`,`ArrowUp`,`ArrowDown`].includes(e.key)&&(e.preventDefault(),r+=e.key===`ArrowLeft`?-.15:e.key===`ArrowRight`?.15:0,i=Math.max(-1,Math.min(1,i+(e.key===`ArrowUp`?-.1:e.key===`ArrowDown`?.1:0))),u())};let d=new ResizeObserver(()=>l.update(c()));d.observe(I);let f=V((e,n)=>{a||(r+=n*t.speed*.3,u())},!e.reduced&&t.speed>0);return()=>{f(),d.disconnect(),l.destroy()}}function G(e){let{code:t}=e,n=e.mode===`light`,r=document.createElement(`nav`);r.setAttribute(`aria-label`,`Workspace dock`),r.style.cssText=`display:flex;gap:8px;padding:10px;border:1px solid ${n?`#ccd0d9`:`#363945`};border-radius:18px;background:${n?`#ffffffdd`:`#202229dd`};box-shadow:0 12px 30px #00000018;align-items:end`,I.style.display=`grid`,I.style.placeItems=`center`,I.append(r);let i=[`M3 10 12 3l9 7v10H3Z M9 20v-7h6v7`,`M3 6h7l2 3h9v11H3Z`,`M5 4h14v16H5Z M8 8h8M8 12h8M8 16h5`,`M4 5h16v12H9l-5 4Z`,`M12 3v4m0 10v4M3 12h4m10 0h4M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3`],a=[`Home`,`Projects`,`Documents`,`Messages`,`Settings`],o=-1,s=0,c=i.map((e,t)=>{let i=document.createElement(`button`);return i.title=a[t],i.setAttribute(`aria-label`,a[t]),i.innerHTML=`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${e}"/></svg>`,i.style.cssText=`position:relative;display:grid;place-items:center;width:46px;height:46px;border:0;border-radius:11px;color:${n?`#343947`:`#dce0e9`};background:${n?`#f0f2f6`:`#2c2f39`};cursor:pointer;transform-origin:center bottom;outline-offset:3px`,i.onpointerenter=i.onfocus=()=>{o=t,l(0)},i.onpointerleave=i.onblur=()=>{o=-1,l(0)},i.onclick=()=>{s=t,l(0)},r.append(i),i});function l(r){c.forEach((i,a)=>{let c=o<0?5:Math.abs(o-a),l=c<2?(1-c/2)*t.intensity:0;i.style.transform=`translateY(${-l*12+(o<0&&!e.reduced?Math.sin(r*t.speed*2+a*.6)*t.intensity*2:0)}px) scale(${1+l*.3})`,i.style.color=a===s?t.colors[0]:n?`#343947`:`#dce0e9`,i.setAttribute(`aria-current`,a===s?`page`:`false`)})}let u=new ResizeObserver(()=>{r.style.transform=`scale(${Math.min(1,I.clientWidth/310,I.clientHeight/100)})`});u.observe(I);let d=V(l,!e.reduced&&t.speed>0);return()=>{d(),u.disconnect()}}window.addEventListener(`message`,async e=>{if(e.source!==parent||e.data?.type!==`build-creative-update`)return;let t=e.data.input;try{if(F(t.code),!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t.background)||![`light`,`dark`].includes(t.mode)||typeof t.reduced!=`boolean`||typeof t.interactive!=`boolean`)return;let e=++R;L(),I.replaceChildren(),I.removeAttribute(`style`),I.style.background=t.background;let n=t.code.id===`floating-dock`?G(t):t.code.id===`interactive-globe`?W(t):await U(t,e);if(e!==R){n?.();return}L=n??(()=>{}),parent.postMessage({type:`build-creative-status`,status:`ready`},`*`)}catch{I.textContent=`Preview unavailable — WebGL may be disabled.`,parent.postMessage({type:`build-creative-status`,status:`error`},`*`)}}),window.addEventListener(`keydown`,e=>{e.key===`Escape`&&parent.postMessage({type:`build-creative-escape`},`*`)}),window.addEventListener(`pagehide`,()=>{R++,L()}),parent.postMessage({type:`build-creative-ready`},`*`)})();