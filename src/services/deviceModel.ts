import {
  CircleGeometry, Color, PointLight, ExtrudeGeometry, Group,
  HemisphereLight, Mesh, MeshPhongMaterial, OrthographicCamera,
  Scene, Shape, WebGLRenderer,
} from "three";
import { androidPhone, pixel } from "./devices";

// Dimensions are in the frame’s 650-unit portrait coordinate system.
const extent = 760;
function roundedPlate(width: number, height: number, depth: number, radius: number, bevel: number) {
  const x = width / 2 - bevel, y = height / 2 - bevel, r = radius - bevel;
  const outline = new Shape();
  outline.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  outline.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  outline.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  outline.absarc(-x + r, -y + r, r, Math.PI, 1.5 * Math.PI, false);
  return new ExtrudeGeometry(outline, {
    depth: depth - 2 * bevel, bevelSize: bevel, bevelThickness: bevel,
    bevelSegments: 4, curveSegments: 10,
  }).center();
}

function buildPhone(index: number) {
  const phone = new Group();
  const ios = index !== pixel && index !== androidPhone;
  const radius = ios ? 55 : 42;
  const metal = ios ? 0xb5afa6 : 0x66696f;
  const glass = ios ? 0x817c76 : 0x35383d;
  const black = 0x08090c;
  const finish = (color: number) => new MeshPhongMaterial({
    color, shininess: color === glass ? 18 : 54,
    specular: new Color(color === metal ? 0xbebebe : 0x393939),
  });
  function plate(w: number, h: number, depth: number, r: number, bevel: number, color: number, x: number, y: number, z: number) {
    const mesh = new Mesh(roundedPlate(w, h, depth, r, bevel), finish(color));
    mesh.position.set(x, y, z);
    phone.add(mesh);
    return mesh;
  }

  plate(318, 650, 36, radius, 4, metal, 0, 0, 0);
  plate(311, 643, 3, radius - 3, 1, black, 0, 0, 18);
  plate(311, 643, 3, radius - 3, 1, glass, 0, 0, -18);
  for (const side of [-1, 1]) {
    for (const y of [-255, 255]) {
      plate(30, 3, 1, 1, .2, 0x474543, side * 159, y, 0).rotation.y = Math.PI / 2;
    }
  }
  const keys = ios ? [[-1, 192, 27], [-1, 132, 49], [-1, 70, 49], [1, 91, 77]] : [[1, 156, 48], [1, 66, 89]];
  for (const [side, y, height] of keys) {
    plate(12, height, 4, 6, 1, metal, side * 160, y, 0).rotation.y = Math.PI / 2;
  }
  plate(43, 12, 2, 6, .5, black, 0, -325, 0).rotation.x = Math.PI / 2;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const speaker = new Mesh(new CircleGeometry(2.6, 12), finish(black));
      speaker.position.set(side * (38 + i * 10), -325.1, 0);
      speaker.rotation.x = Math.PI / 2;
      phone.add(speaker);
    }
  }

  // The camera assemblies project from the rear glass, with separate metal and optical layers.
  if (ios) plate(152, 160, 10, 37, 3, glass, 66, 231, -24);
  else {
    plate(282, 92, 15, 46, 3, metal, 0, 222, -26);
    plate(206, 66, 3, 33, 1, black, 24, 222, -34);
  }
  const lenses = ios ? [[102, 269], [102, 194], [38, 231]] : [[94, 222], [25, 222], [-45, 222]];
  const base = ios ? -29 : -35;
  for (const [x, y] of lenses) {
    plate(62, 62, 9, 31, 2, metal, x, y, base - 4);
    plate(56, 56, 2, 28, .5, black, x, y, base - 9);
    plate(33, 33, 2, 16.5, .5, 0x222638, x, y, base - 10);
    plate(22, 22, 2, 11, .5, 0x080e22, x, y, base - 11);
    plate(6, 6, 1, 3, .2, 0x596f94, x + 5, y + 5, base - 12);
  }
  plate(19, 19, 2, 9.5, .5, 0xf7e7d7, ios ? 38 : -106, ios ? 282 : 236, base);
  plate(ios ? 23 : 9, ios ? 23 : 9, 2, ios ? 11.5 : 4.5, .5, black, ios ? 38 : -106, ios ? 181 : 208, base);

  // The live display stays in the DOM so video frames never need to be copied to WebGL.
  return { phone, dispose() {
    for (const child of phone.children) {
      if (child instanceof Mesh) { child.geometry.dispose(); child.material.dispose(); }
    }
  } };
}

export function createDeviceModel(host: HTMLElement, index: number) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  const scene = new Scene();
  const camera = new OrthographicCamera(-extent / 2, extent / 2, extent / 2, -extent / 2, 1, 2000);
  camera.position.z = 1000;
  const key = new PointLight(0xfff8f0, 580000);
  key.position.set(395, 415, 380);
  const rim = new PointLight(0xdde9ff, 370000);
  rim.position.set(-360, -260, 405);
  scene.add(new HemisphereLight(0xffffff, 0xd5d6dd, 1.15), key, rim);
  const canvas = renderer.domElement;
  host.append(canvas);
  const model = buildPhone(index);
  scene.add(model.phone);
  const draw = () => renderer.render(scene, camera);
  function resize() {
    const size = Math.min(1520, Math.ceil(host.clientHeight * extent / 650 * window.devicePixelRatio));
    if (size && canvas.width !== size) {
      renderer.setSize(size, size, false);
      draw();
    }
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  return {
    orient(pitch: number, yaw: number, widthScale: number) {
      model.phone.scale.x = widthScale;
      model.phone.rotation.set(pitch, yaw, 0);
      draw();
    },
    dispose() {
      observer.disconnect();
      model.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
